"""ground.py picture light|dark words: is the page behind everything really that colour?"""
import sys, zlib, struct

def pixels(path):
    data = open(path, "rb").read()
    at, idat = 8, b""
    while at < len(data):
        n, kind = struct.unpack(">I4s", data[at:at + 8])
        body = data[at + 8:at + 8 + n]
        if kind == b"IHDR": w, h, depth, colour = struct.unpack(">IIBB", body[:10])
        if kind == b"IDAT": idat += body
        at += n + 12
    step = {2: 3, 6: 4}[colour]
    assert depth == 8
    raw, row, rows = zlib.decompress(idat), bytearray(w * step), []
    for y in range(h):
        line = raw[y * (w * step + 1):(y + 1) * (w * step + 1)]
        kind, now = line[0], bytearray(line[1:])
        for i in range(len(now)):
            a = now[i - step] if i >= step else 0
            b = row[i]
            c = row[i - step] if i >= step else 0
            if kind == 1: now[i] = (now[i] + a) & 255
            elif kind == 2: now[i] = (now[i] + b) & 255
            elif kind == 3: now[i] = (now[i] + (a + b) // 2) & 255
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                now[i] = (now[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        row = now
        rows.append(row)
    return w, h, step, rows

path, want, words = sys.argv[1:4]
w, h, step, rows = pixels(path)
# The narrow empty margin on the left, from below the status bar to above the tab bar.
margin = [tuple(rows[y][w // 100 * step:w // 100 * step + 3]) for y in range(h // 10, h * 8 // 10, 20)]
colour = max(set(margin), key=margin.count)
expected = {"light": (255, 255, 255), "dark": (0x17, 0x18, 0x1B)}[want]
good = all(abs(a - b) <= 2 for a, b in zip(colour, expected)) and margin.count(colour) > len(margin) * 0.9
print(f"{'ok   ' if good else 'FAIL '} {words} (page colour #{colour[0]:02X}{colour[1]:02X}{colour[2]:02X})")
sys.exit(0 if good else 1)
