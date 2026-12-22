#!/usr/bin/env python3
"""Can the phone's clock be read? Looks at the top left of each screenshot, where the
clock is: the page behind it must be light (or dark), and the clock must stand out.

Usage: clock-readable.py <screenshot> <light|dark> [<screenshot> <light|dark> ...]
A screenshot that is missing, or a clock that does not stand out, fails the check.
"""
import statistics
import subprocess
import sys


def pillow():
    try:
        from PIL import Image
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--user", "--break-system-packages", "pillow"], check=True)
        import site
        sys.path.append(site.getusersitepackages())
        from PIL import Image
    return Image


Image = pillow()
failed = False
for path, want in zip(sys.argv[1::2], sys.argv[2::2]):
    try:
        im = Image.open(path).convert("L")
    except OSError as error:
        print(f"FAIL {path}: {error}")
        failed = True
        continue
    # Left third only: the camera and the battery are elsewhere.
    bar = list(im.crop((round(im.width * 0.03), round(im.height * 0.008), round(im.width * 0.33), round(im.height * 0.045))).tobytes())
    page = statistics.median(bar)
    clock = max(bar, key=lambda v: abs(v - page))
    right_page = page > 200 if want == "light" else page < 90
    readable = abs(clock - page) > 120
    ok = right_page and readable
    failed = failed or not ok
    print(f"{'ok  ' if ok else 'FAIL'} {path}: {want} page {page:.0f}, clock {clock}{'' if readable else ' (cannot be read)'}{'' if right_page else ' (wrong page colour)'}")
sys.exit(1 if failed else 0)
