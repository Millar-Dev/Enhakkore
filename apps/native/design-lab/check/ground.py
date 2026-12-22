"""ground.py picture light|dark words: is the page behind everything really that colour?"""
import sys
from PIL import Image

path, want, words = sys.argv[1:4]
im = Image.open(path).convert("RGB")
w, h = im.size
# The narrow empty margin on the left, from below the status bar to above the tab bar.
margin = [im.getpixel((w // 100, y)) for y in range(h // 10, h * 8 // 10, 20)]
colour = max(set(margin), key=margin.count)
expected = {"light": (255, 255, 255), "dark": (0x17, 0x18, 0x1B)}[want]
good = all(abs(a - b) <= 2 for a, b in zip(colour, expected)) and margin.count(colour) > len(margin) * 0.9
print(f"{'ok   ' if good else 'FAIL '} {words} (page colour #{colour[0]:02X}{colour[1]:02X}{colour[2]:02X})")
sys.exit(0 if good else 1)
