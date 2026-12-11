"""Unpack already checksum-checked wheels into Nakama's own site-packages. No pip, no resolver, no network.

Usage: python -I -B unpack.py <site-packages> <wheel> [<wheel> ...]
A wheel is a zip: every member lands under site-packages, except headers (torch/include, never needed to run) and
`*.data/scripts|headers|data`. `*.data/purelib|platlib` members land in site-packages itself. A member that would leave
site-packages is refused. One line per wheel on stdout: `unpacked <name> <files>`.
"""
from pathlib import Path, PurePosixPath
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from local_only import install
install()

SKIP_PREFIXES = ('torch/include/',)


def target_for(name):
    parts = PurePosixPath(name).parts
    if parts and parts[0].endswith('.data'):
        if len(parts) > 2 and parts[1] in ('purelib', 'platlib'):
            return PurePosixPath(*parts[2:])
        return None
    if name.startswith(SKIP_PREFIXES):
        return None
    return PurePosixPath(name)


def unpack(site, wheel):
    count = 0
    with zipfile.ZipFile(wheel) as archive:
        for info in archive.infolist():
            if info.is_dir():
                continue
            relative = target_for(info.filename)
            if relative is None:
                continue
            destination = (site / Path(*relative.parts)).resolve()
            if relative.is_absolute() or '..' in relative.parts or not destination.is_relative_to(site):
                raise RuntimeError('Wheel member leaves site-packages: ' + info.filename)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as source, open(destination, 'wb') as out:
                while True:
                    block = source.read(1 << 20)
                    if not block:
                        break
                    out.write(block)
            count += 1
    return count


def main():
    site = Path(sys.argv[1]).resolve()
    site.mkdir(parents=True, exist_ok=True)
    for wheel in sys.argv[2:]:
        print('unpacked', Path(wheel).name, unpack(site, wheel), flush=True)


main()
