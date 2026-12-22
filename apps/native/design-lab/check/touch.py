"""touch.py folder sheet|hold: a real finger on the sheet or on the hold button, measured on the screen.

Expects the light theme, with "Short sheet" or "Hold to delete" in view. Sends real touch events
through Android and looks at where the sheet is while the finger is still down.
"""
import io, re, subprocess, sys, time
from pathlib import Path
from PIL import Image

out, what = Path(sys.argv[1]), sys.argv[2]
bad = 0


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=True).stdout


def ok(words, good, seen=""):
    global bad
    bad += not good
    line = f"{'ok   ' if good else 'FAIL '} {words}{f' ({seen})' if seen != '' else ''}"
    print(line, flush=True)
    with open(out / "results.txt", "a") as f:
        f.write(line + "\n")


def picture(name=None):
    im = Image.open(io.BytesIO(adb("exec-out", "screencap", "-p"))).convert("RGB")
    if name:
        im.save(out / f"{name}.png")
    return im


def where(pattern):
    """The middle of the first thing on the screen with that id or words, or None."""
    for _ in range(4):
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
            xml = adb("shell", "cat", "/sdcard/ui.xml").decode(errors="replace")
        except subprocess.CalledProcessError:
            time.sleep(1)
            continue
        for node in re.findall(r"<node [^>]*>", xml):
            if re.search(rf'(text|content-desc|resource-id)="{pattern}"', node):
                a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
                return (a + c) // 2, (b + d) // 2
        return None
    return None


def edge(im):
    """How far down the screen the sheet starts: the first pure white row over the dimmed page."""
    x = im.width // 10
    if im.getpixel((x, im.height // 20)) == (255, 255, 255):
        return None  # the page is not dimmed: no sheet
    return next((y for y in range(im.height // 20, im.height) if im.getpixel((x, y)) == (255, 255, 255)), None)


def finger(kind, x, y):
    adb("shell", "input", "motionevent", kind, str(x), str(y))


def tap(x, y):
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(1.5)


if what == "hold":
    x, y = where("hold") or where("Hold to delete") or (0, 0)
    press = lambda ms: (adb("shell", "input", "swipe", str(x), str(y), str(x), str(y), str(ms)), time.sleep(1))
    ok("the hold button is in view", x > 0)
    press(450)
    ok("half a hold deletes nothing and asks nothing", where("Hold to delete") is not None and where("Sample deleted") is None)
    press(1500)
    picture("hold-deleted")
    ok("a full hold deletes", where("Sample deleted") is not None)

for time_ in ("first", "second") if what == "sheet" else ():
    button = where("Short sheet")
    if not button:
        ok(f"{time_} opening: the button is in view", False)
        break
    tap(*button)
    rest = edge(picture(f"sheet-{time_}-1-open"))
    ok(f"{time_} opening: the sheet is open", rest is not None, rest)
    if rest is None:
        break
    x, y = picture().width // 2, rest + 90
    finger("DOWN", x, y)
    for step in (40, 100, 180, 260):
        finger("MOVE", x, y + step)
    time.sleep(0.3)
    held = edge(picture(f"sheet-{time_}-2-held"))
    ok(f"{time_} opening: the sheet follows the finger", held is not None and 180 <= held - rest <= 275, f"finger moved 260 px, sheet {None if held is None else held - rest}")
    for step in (180, 90, 60):
        finger("MOVE", x, y + step)
    time.sleep(0.3)
    finger("UP", x, y + 60)
    time.sleep(1)
    back = edge(picture())
    ok(f"{time_} opening: let go near the top, it goes back", back == rest, f"{rest} then {back}")
    adb("shell", "input", "swipe", str(x), str(y), str(x), str(y + 620), "250")
    time.sleep(1.5)
    ok(f"{time_} opening: thrown down, it closes", edge(picture(f"sheet-{time_}-3-thrown")) is None)
    if where("Copy link"):
        adb("shell", "input", "keyevent", "BACK")
        time.sleep(1)

sys.exit(1 if bad else 0)
