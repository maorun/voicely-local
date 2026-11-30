#!/usr/bin/env python3
"""Generate the 44x44 menu-bar PNG icons (22 pt @2x) with the standard library only."""
import struct, sys, zlib
from pathlib import Path

SIZE = 44

def png(pixels):
    raw = b"".join(b"\x00" + bytes(v for px in row for v in px) for row in pixels)
    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

def canvas(shape, color):
    # shape(x, y) returns coverage 0..1; sample 4x4 per pixel for anti-aliasing.
    rows = []
    for y in range(SIZE):
        row = []
        for x in range(SIZE):
            c = sum(shape(x + (i + .5) / 4, y + (j + .5) / 4) for i in range(4) for j in range(4)) / 16
            row.append((*color, round(255 * c)))
        rows.append(row)
    return rows

def inside_capsule(x, y, cx, top, bottom, r):
    if abs(x - cx) > r: return False
    if top + r <= y <= bottom - r: return True
    cy = top + r if y < top + r else bottom - r
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r

def mic(x, y):
    c = 22.0
    if inside_capsule(x, y, c, 6, 25, 6): return 1.0           # capsule
    d = ((x - c) ** 2 + (y - 22) ** 2) ** .5
    if y >= 22 and 9.5 <= d <= 11.5 and y <= 32: return 1.0    # pickup arc
    if abs(x - c) <= 1 and 32 <= y <= 37: return 1.0           # stem
    if abs(y - 37.5) <= 1 and abs(x - c) <= 5: return 1.0      # base
    return 0.0

def recording(x, y):  # filled disc around the microphone
    return 1.0 if (x - 22) ** 2 + (y - 22) ** 2 <= 17 ** 2 else 0.0

def rewriting(x, y):  # three dots
    return 1.0 if any((x - cx) ** 2 + (y - 22) ** 2 <= 4.2 ** 2 for cx in (9, 22, 35)) else 0.0

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
# idle and rewriting are black template images, recording is a red disc (not a template).
(out / "idle.png").write_bytes(png(canvas(mic, (0, 0, 0))))
(out / "rewriting.png").write_bytes(png(canvas(rewriting, (0, 0, 0))))
(out / "recording.png").write_bytes(png(canvas(recording, (255, 59, 48))))
