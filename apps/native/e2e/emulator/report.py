#!/usr/bin/env python3
"""Report for .github/workflows/android-check.yml.

Prints each screenshot into the job log as a small JPEG in base64 text between
=====SCREENSHOT name===== and =====END===== lines (so it can be read even where
artifacts cannot be downloaded), then the phone's log lines about loading
images, any crash, and the end of Maestro's own log. Everything also goes into
the "android-check" artifact.
"""
import base64
import glob
import io
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

out = Path(sys.argv[1] if len(sys.argv) > 1 else "android-check")
out.mkdir(exist_ok=True)
maestro_home = Path.home() / ".maestro" / "tests"


def pillow():
    try:
        from PIL import Image  # noqa: F401
    except ImportError:
        for extra in ([], ["--break-system-packages"]):
            if subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--user", *extra, "pillow"]).returncode == 0:
                break
        import site
        sys.path.append(site.getusersitepackages())
    from PIL import Image
    return Image


# Screenshots: the evidence folder, next to the flow, and Maestro's own folder (failure shots).
shots = {}
for pattern in (str(out / "**" / "*.png"), "apps/native/e2e/emulator/*.png", str(maestro_home / "**" / "*.png")):
    for name in glob.glob(pattern, recursive=True):
        p = Path(name)
        if p.is_relative_to(out):
            shots[str(p.relative_to(out))] = p
            continue
        if p.name in shots:  # already copied by run.sh
            continue
        key = f"maestro-{p.parent.name}-{p.name}" if maestro_home in p.parents else p.name
        shutil.copy(p, out / key)
        shots[key] = out / key

status = (out / "maestro-exit.txt").read_text().strip() if (out / "maestro-exit.txt").exists() else "not run"
print(f"Maestro exit status: {status}")
print(f"Screenshots: {', '.join(sorted(shots)) or 'none'}")

if shots:
    Image = pillow()
    for key in sorted(shots):
        im = Image.open(shots[key]).convert("RGB")
        width = int(os.environ.get("SHOT_WIDTH", "360"))
        small = im.resize((width, round(im.height * width / im.width)))
        buf = io.BytesIO()
        small.save(buf, "JPEG", quality=72)
        data = base64.b64encode(buf.getvalue()).decode()
        print(f"=====SCREENSHOT {key} {im.width}x{im.height}=====")
        for i in range(0, len(data), 1000):
            print(data[i : i + 1000])
        print("=====END=====")

logcat = out / "logcat.txt"
if logcat.exists():
    wanted = re.compile(r"Glide|ExpoImage|expo\.modules\.image|okhttp|SSL|UnknownHost|ReactNativeJS|AndroidRuntime|FATAL", re.I)
    lines = [l.rstrip() for l in logcat.read_text(errors="replace").splitlines() if wanted.search(l)]
    print(f"===== phone log: {len(lines)} matching lines (last 120) =====")
    for line in lines[-120:]:
        print(line[:400])

api_log = Path("/tmp/android-check-api.log")
if api_log.exists():
    shutil.copy(api_log, out / "api.log")
    print("===== test API log (last 40 lines) =====")
    for line in api_log.read_text(errors="replace").splitlines()[-40:]:
        print(line[:300])

if status not in ("0", "not run"):
    for log in sorted(maestro_home.glob("*/maestro.log"))[-1:]:
        shutil.copy(log, out / "maestro.log")
        print(f"===== {log} (last 80 lines) =====")
        for line in log.read_text(errors="replace").splitlines()[-80:]:
            print(line[:400])
