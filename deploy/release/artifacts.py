#!/usr/bin/env python3
"""Validate the release format and sign checksums with an independent OpenSSL executable."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import tomllib

HERE = Path(__file__).resolve().parent
REPO = "ittking/orbit"
SERVER = "orbit-server-linux-x86_64.tar.gz"
CLI = "orbit-x86_64-unknown-linux-gnu.tar.gz"
CORE = {SERVER, CLI, "install.sh", "server-install.sh", "orbit-latest.json", "base-commit.txt"}
PROGRAMS = {"orbit", *("orbit-" + n for n in ("helper", "router", "runtime", "builder", "server"))}
UPDATER = {"auto-update/update.sh", "auto-update/orbit-auto-update.service", "auto-update/orbit-auto-update.timer"}
TOOLS = {"node22", "python3.12", "python3.14", "go", "rust", "bun", "gcc", "postgres18"}
SPKI = bytes.fromhex("302a300506032b6570032100")
RING = bytes.fromhex("3051020101300506032b657004220420")
PKCS8 = bytes.fromhex("302e020100300506032b657004220420")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,7})(?:\.(?:0|[1-9][0-9]{0,7})){2}")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def public(path=HERE / "release-key.pub"):
    key = next(line.strip() for line in path.read_text().splitlines()
               if line.strip() and not line.strip().startswith("#"))
    require(len(base64.b64decode(key, validate=True)) == 32, "Expected an Ed25519 public key")
    return key


def openssl(*args):
    return subprocess.check_output([os.environ.get("OPENSSL", "openssl"), *map(str, args)],
                                   stderr=subprocess.DEVNULL)


def private(secret):
    key = base64.b64decode(secret, validate=True)
    # ring emits RFC 5958 with an optional public key. OpenSSL accepts the RFC 8410
    # PKCS#8 form without that field. The derived public key is checked before signing.
    if key.startswith(RING) and len(key) == 83 and key[48:51] == bytes.fromhex("812100"):
        return PKCS8 + key[16:48]
    require(key.startswith(PKCS8) and len(key) == 48, "Expected an Ed25519 PKCS#8 key")
    return key


def sign(files, secret, key):
    with tempfile.TemporaryDirectory() as temp:
        pk = Path(temp) / "key.der"
        pk.write_bytes(private(secret))
        require(openssl("pkey", "-inform", "DER", "-in", pk, "-pubout", "-outform", "DER")
                == SPKI + base64.b64decode(key), "Signing key does not match the release public key")
        for file in files:
            sig = openssl("pkeyutl", "-sign", "-rawin", "-keyform", "DER", "-inkey", pk, "-in", file)
            require(len(sig) == 64, "Expected an Ed25519 signature")
            file.with_name(file.name + ".sig").write_bytes(base64.b64encode(sig) + b"\n")


def verify(file, key):
    with tempfile.TemporaryDirectory() as temp:
        pub, sig = Path(temp) / "pub.der", Path(temp) / "signature"
        pub.write_bytes(SPKI + base64.b64decode(key))
        signature = base64.b64decode(file.with_name(file.name + ".sig").read_bytes().strip(), validate=True)
        require(len(signature) == 64, "Expected an Ed25519 signature")
        sig.write_bytes(signature)
        openssl("pkeyutl", "-verify", "-rawin", "-pubin", "-keyform", "DER", "-inkey", pub,
                "-in", file, "-sigfile", sig)


def archive(path, expected, programs):
    result = None
    with tarfile.open(path, "r|gz") as tf:
        found = set()
        for item in tf:
            name = item.name.removeprefix("./")
            if item.isdir() and (name in ("", ".") or (name == "auto-update" and UPDATER <= expected)):
                continue
            require(name in expected and name not in found and item.isfile() and item.size,
                    f"Unexpected archive entry in {path.name}")
            found.add(name)
            if name in programs:
                ident = tf.extractfile(item).read(20)
                require(ident[:6] == b"\x7fELF\x02\x01" and ident[18:20] == b"\x3e\x00"
                        and item.mode & 0o111, f"Invalid Linux x86_64 program: {name}")
            if name == "tools.json":
                result = json.load(tf.extractfile(item))
        require(found == expected, f"Missing files in {path.name}: {sorted(expected - found)}")
    return result


def metadata(out, version, sha):
    config = json.loads((HERE / "release.json").read_text())
    out.joinpath("base-commit.txt").write_text(sha + "\n")
    out.joinpath("orbit-latest.json").write_text(json.dumps(
        dict(config, version=version, servers=True), indent=2) + "\n")


def files(out, signed=False):
    tools = out / "tools"
    require(tools.is_dir() and not tools.is_symlink(), "Missing tools directory")
    expected = CORE | {"tools"}
    if signed:
        expected |= {"SHA256SUMS", "SHA256SUMS.sig", *(asset + suffix for asset in (SERVER, CLI)
                                                     for suffix in (".sha256", ".sha256.sig"))}
    require({p.name for p in out.iterdir()} == expected, "Unexpected or missing release assets")
    paths = [*(out / n for n in CORE), *tools.iterdir()]
    require(all(p.is_file() and not p.is_symlink() for p in paths), "Expected regular release files")
    return paths


def check(out, version, sha, signed=False):
    require(VERSION.fullmatch(version) and re.fullmatch(r"[0-9a-f]{40}", sha), "Invalid release identity")
    paths = files(out, signed)
    info = json.loads((out / "orbit-latest.json").read_text())
    require(info["version"] == version and info["servers"] is True
            and (out / "base-commit.txt").read_text() == sha + "\n", "Wrong build identity")
    require(VERSION.fullmatch(info["min_cli"]) and version_tuple(info["min_cli"]) <= version_tuple(version),
            "Invalid minimum CLI")
    docs = {"LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"}
    index = archive(out / SERVER, PROGRAMS | docs | UPDATER | {"base.tgz", "tools.json", "web.tgz", "image.zip",
                     "setup.sh", "settings.sh", "uninstall.sh", "geoip.sh"}, PROGRAMS)
    archive(out / CLI, {"orbit"} | docs, {"orbit"})
    require(index["from"] == f"https://github.com/{REPO}/releases/download/tools"
            and set(index["packs"]) == TOOLS, "Invalid tool origin or incomplete tool inventory")
    names = set()
    for name, entry in index["packs"].items():
        value = entry["sha256"]
        file = f"orbit-tool-{name}-{value[:12]}-linux-x86_64.tar.gz"
        require(re.fullmatch("[0-9a-f]{64}", value) and entry["file"] == file, "Invalid tool name or digest")
        path = out / "tools" / file
        require(path.stat().st_size == entry["bytes"] and digest(path) == value, f"Invalid tool: {file}")
        names.add(file)
    require({p.name for p in (out / "tools").iterdir()} == names, "Unexpected tools")
    return paths


def version_tuple(version):
    return tuple(map(int, version.split(".")))


def checksums(out, version, paths):
    small = [(out / a).with_name(a + ".sha256") for a in (SERVER, CLI)]
    content = [f"{digest(out / SERVER)}  orbit-server-{version}-linux-x86_64.tar.gz\n",
               f"{digest(out / CLI)}  {CLI}\n"]
    combined = "".join(f"{digest(p)}  {p.relative_to(out).as_posix()}\n" for p in sorted(paths))
    return dict(zip([*small, out / "SHA256SUMS"], [*content, combined]))


def main(args):
    mode, *args = args
    if mode == "version":
        version = tomllib.loads((HERE.parents[1] / "crates/cli/Cargo.toml").read_text())["package"]["version"]
        require(VERSION.fullmatch(version), "Expected a stable CLI version")
        print(version)
        return
    if mode in ("installer", "server-installer"):
        source, output = map(Path, args)
        text = source.read_text()
        if mode == "server-installer":
            require(re.findall(r"^RELEASE_PUBLIC_KEY=(.*)$", text, re.M) == [public()]
                    and 'openssl pkeyutl -verify' in text and '[ -n "$want" ] || signed_digest' in text,
                    "Server installer must verify releases with the same public key")
            output.write_text(text)
        else:
            require(text.count("@ORBIT_RELEASE_PUBLIC_KEY@") == 1, "Missing installer key marker")
            output.write_text(text.replace("@ORBIT_RELEASE_PUBLIC_KEY@", public()))
        return
    if mode == "probe":
        secret = os.environ.pop("ORBIT_RELEASE_KEY_PK8", "")
        with tempfile.TemporaryDirectory() as temp:
            probe = Path(temp) / "probe"
            probe.write_bytes(b"Orbit release signing probe\n")
            sign([probe], secret, public())
            verify(probe, public())
        return
    out, version, sha = Path(args[0]), *args[1:]
    if mode == "metadata":
        metadata(out, version, sha)
    elif mode == "check":
        check(out, version, sha)
    elif mode == "sign":
        secret = os.environ.pop("ORBIT_RELEASE_KEY_PK8", "")
        require(VERSION.fullmatch(version), "Invalid version")
        results = checksums(out, version, files(out))
        for path, content in results.items():
            path.write_text(content)
        sign(results, secret, public())
    elif mode == "verify":
        for path, content in checksums(out, version, check(out, version, sha, signed=True)).items():
            require(path.read_text() == content, f"Incorrect checksum file: {path.name}")
            verify(path, public())
    else:
        raise ValueError("Unknown release operation")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, OSError, subprocess.CalledProcessError, KeyError, StopIteration, tarfile.TarError) as exc:
        sys.exit("Orbit release validation failed: " + (
            "OpenSSL rejected the key or signature" if isinstance(exc, subprocess.CalledProcessError) else str(exc)))
