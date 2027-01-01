import base64
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

import artifacts as a
import remote
import brand


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def test_nested_archive_non_utf8_paths_are_scanned(self):
        for content in (b'safe', b'fork' + b'rail'):
            archive = io.BytesIO()
            with tarfile.open(fileobj=archive, mode='w:gz', format=tarfile.GNU_FORMAT) as tar:
                entry = tarfile.TarInfo('lib/invalid-\udcff')
                entry.size = len(content)
                tar.addfile(entry, io.BytesIO(content))
            archive.seek(0)
            if content == b'safe':
                brand.check('pack!nested.tgz', archive)
            else:
                with self.assertRaisesRegex(ValueError, 'Legacy reference'):
                    brand.check('pack!nested.tgz', archive)

    def test_installers_pin_the_release_key(self):
        for mode, source in [('server-installer', a.HERE.parent / 'server/install.sh'),
                             ('installer', a.HERE / 'install.sh')]:
            path = self.root / mode
            a.main([mode, str(source), str(path)])
            self.assertIn(a.public(), path.read_text())

    def test_sign_ring_key_and_reject_tampering(self):
        pk = self.root / "key.der"
        pk.write_bytes(a.openssl("genpkey", "-algorithm", "Ed25519", "-outform", "DER"))
        public = a.openssl("pkey", "-inform", "DER", "-in", pk, "-pubout", "-outform", "DER")[-32:]
        ring = a.RING + pk.read_bytes()[16:] + bytes.fromhex("812100") + public
        secret, key = (base64.b64encode(value).decode() for value in (ring, public))
        message = self.root / "archive.sha256"
        message.write_text("0" * 64 + "  orbit-server-1.0.0-linux-x86_64.tar.gz\n")
        a.sign([message], secret, key)
        a.verify(message, key)
        with self.assertRaises(ValueError):
            a.sign([message], secret, base64.b64encode(b"X" * 32).decode())
        message.write_text(message.read_text().replace("1.0.0", "1.0.1"))
        with self.assertRaises(subprocess.CalledProcessError):
            a.verify(message, key)

    def test_first_release_and_monotonic_history(self):
        remote.history([[]], "v1.0.0")
        legacy = dict(tag_name="v9.0.0", draft=False, prerelease=False, assets=[{"name": "legacy.json"}])
        baseline = dict(legacy, tag_name="v1.0.0", assets=[{"name": "orbit-latest.json"}])
        draft = dict(baseline, tag_name="v1.0.1", draft=True, id=7)
        remote.history([[legacy]], "v1.0.0")
        remote.history([[legacy, baseline], [draft]], "v1.0.1", "7")
        for pages, tag in (([[baseline]], "v0.9.0"), ([[baseline]], "v1.0.0"),
                           ([[draft]], "v1.0.1"), ({"message": "Not Found"}, "v1.0.0")):
            with self.assertRaises(ValueError):
                remote.history(pages, tag)

    def test_inventory(self):
        file = self.root / "asset"
        file.write_bytes(b"test")
        row = dict(name=file.name, size=file.stat().st_size, state="uploaded", digest="sha256:" + a.digest(file))
        remote.assets([[row]], self.root, True)
        file.write_bytes(b"edit")
        with self.assertRaises(ValueError):
            remote.assets([[row]], self.root, True)

    def test_package_and_tool_integrity(self):
        root = self.root / "dist"
        tools = root / "tools"
        tools.mkdir(parents=True)
        sha = "b" * 40
        a.metadata(root, "1.0.0", sha)
        for name in ("install.sh", "server-install.sh"):
            (root / name).write_bytes(b"test")
        index = {"from": f"https://github.com/{a.REPO}/releases/download/tools", "packs": {}}
        for name in a.TOOLS:
            payload = name.encode()
            digest = a.hashlib.sha256(payload).hexdigest()
            filename = f"orbit-tool-{name}-{digest[:12]}-linux-x86_64.tar.gz"
            (tools / filename).write_bytes(payload)
            index["packs"][name] = dict(file=filename, sha256=digest, bytes=len(payload), shows=name)
        ident = b"\x7fELF\x02\x01" + b"\0" * 12 + b"\x3e\x00"
        docs = {name: b"test" for name in ("LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt")}
        packages = {
            a.CLI: dict(docs, orbit=ident),
            a.SERVER: {**docs, **dict.fromkeys(a.PROGRAMS, ident), **dict.fromkeys(a.UPDATER, b"unit"),
                       **dict.fromkeys(("base.tgz", "web.tgz", "image.zip", "setup.sh",
                                        "settings.sh", "uninstall.sh", "geoip.sh"), b"test"),
                       "tools.json": json.dumps(index).encode()},
        }
        for archive, members in packages.items():
            with tarfile.open(root / archive, "w:gz") as tar:
                if archive == a.SERVER:
                    directory = tarfile.TarInfo("./auto-update/")
                    directory.type = tarfile.DIRTYPE
                    tar.addfile(directory)
                for name, value in members.items():
                    item = tarfile.TarInfo("./" + name)
                    item.mode, item.size = 0o755, len(value)
                    tar.addfile(item, io.BytesIO(value))
        paths = a.check(root, "1.0.0", sha)
        self.assertEqual(len(a.checksums(root, "1.0.0", paths)), 3)
        next(tools.iterdir()).write_bytes(b"tampered")
        with self.assertRaises(ValueError):
            a.check(root, "1.0.0", sha)


if __name__ == "__main__":
    unittest.main()
