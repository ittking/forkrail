"""Check tracked paths and contents, including nested archives, without extracting to disk."""
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

legacy = re.compile(rb'fork[ ._-]?rail', re.I)
attributions = {'NOTICE', 'web/NOTICE', 'packages/analytics/LICENSE'}
bundled = {'NOTICE', 'THIRD-PARTY-NOTICES.txt', 'package/LICENSE'}


def check(name, stream=None, depth=0):
    # tarfile preserves undecodable path bytes via surrogateescape.
    if legacy.search(name.encode('utf-8', errors='surrogateescape')):
        raise ValueError(f'Legacy name in path: {name}')
    if stream is None:
        return
    if depth > 8:
        raise ValueError(f'Unexpected archive nesting: {name}')
    leaf = name.split('!')[-1].removeprefix('./')
    if name in attributions or (depth and leaf in bundled):
        return
    if leaf.endswith(('.tar.gz', '.tgz', '.tar')):
        with tarfile.open(fileobj=stream, mode='r|*') as tar:
            for member in tar:
                check(name + '!' + member.name, tar.extractfile(member) if member.isfile() else None, depth + 1)
                if member.issym() or member.islnk():
                    check(member.linkname)
    elif leaf.endswith('.zip'):
        with tempfile.TemporaryFile() as tmp:
            shutil.copyfileobj(stream, tmp)
            with zipfile.ZipFile(tmp) as archive:
                for member in archive.infolist():
                    with archive.open(member) as data:
                        check(name + '!' + member.filename, data, depth + 1)
    else:
        tail = b''
        while chunk := stream.read(1024 * 1024):
            data = tail + chunk
            if legacy.search(data):
                raise ValueError(f'Legacy reference in {name}')
            tail = data[-12:]


if __name__ == '__main__':
    if len(sys.argv) == 1:
        paths = [Path(n) for n in subprocess.check_output(['git', 'ls-files', '-z']).decode().split('\0') if n]
    else:
        paths = list(Path(sys.argv[1]).rglob('*'))
    for path in paths:
        if path.is_symlink():
            check(str(path))
            check(str(path.readlink()))
        elif path.is_file():
            with path.open('rb') as data:
                check(str(path), data)
        else:
            check(str(path))
    print(f'Checked {len(paths)} paths and nested archives')
