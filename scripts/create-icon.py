#!/usr/bin/env python3
"""
Create the desktop app icon: the linked-nodes SystemDesignPartner mark.
"""

from __future__ import annotations

import math
import os
import struct
import zlib
from typing import Callable, Iterable

SIZE = 1024
SCALE = 2
W = SIZE * SCALE
H = SIZE * SCALE

pixels = bytearray(W * H * 4)

Color = tuple[int, int, int, int]
Point = tuple[float, float]

# The mark is drawn on a 32-unit master (docs/logo.svg) centered in a 40-unit
# frame so the desktop icon keeps transparent padding on every platform.
UNIT = SIZE / 40
PAD = 4


def px(v: float) -> float:
    return (v + PAD) * UNIT


FRAME: Color = (142, 124, 222, 255)
TILE: Color = (46, 32, 94, 255)
LINK: Color = (229, 220, 255, 255)
NODE_A: Color = (255, 255, 255, 255)
NODE_B: Color = (199, 182, 255, 255)
NONE: Color = (0, 0, 0, 0)


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def blend_pixel(x: int, y: int, color: Color) -> None:
    if x < 0 or x >= W or y < 0 or y >= H:
        return

    sr, sg, sb, sa = color
    if sa <= 0:
        return

    i = (y * W + x) * 4
    dr, dg, db, da = pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]

    src_a = sa / 255.0
    dst_a = da / 255.0
    out_a = src_a + dst_a * (1 - src_a)
    if out_a <= 0:
        return

    pixels[i] = round((sr * src_a + dr * dst_a * (1 - src_a)) / out_a)
    pixels[i + 1] = round((sg * src_a + dg * dst_a * (1 - src_a)) / out_a)
    pixels[i + 2] = round((sb * src_a + db * dst_a * (1 - src_a)) / out_a)
    pixels[i + 3] = round(out_a * 255)


def logical_bounds(x0: float, y0: float, x1: float, y1: float) -> tuple[int, int, int, int]:
    return (
        max(0, math.floor(x0 * SCALE)),
        max(0, math.floor(y0 * SCALE)),
        min(W, math.ceil(x1 * SCALE)),
        min(H, math.ceil(y1 * SCALE)),
    )


def coverage_from_sdf(distance: float) -> float:
    return clamp(0.5 - distance)


def fill_sdf(
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    distance_at: Callable[[float, float], float],
    color_at: Callable[[float, float], Color],
) -> None:
    bx0, by0, bx1, by1 = logical_bounds(x0, y0, x1, y1)
    for yy in range(by0, by1):
        y = yy / SCALE
        for xx in range(bx0, bx1):
            x = xx / SCALE
            coverage = coverage_from_sdf(distance_at(x, y))
            if coverage <= 0:
                continue
            r, g, b, a = color_at(x, y)
            blend_pixel(xx, yy, (r, g, b, round(a * coverage)))


def rounded_rect_sdf(x: float, y: float, cx: float, cy: float, w: float, h: float, r: float) -> float:
    qx = abs(x - cx) - (w / 2 - r)
    qy = abs(y - cy) - (h / 2 - r)
    outside = math.hypot(max(qx, 0), max(qy, 0))
    inside = min(max(qx, qy), 0)
    return outside + inside - r


def rounded_rect(
    cx: float,
    cy: float,
    w: float,
    h: float,
    r: float,
    fill: Color,
    stroke: Color,
    stroke_width: float,
) -> None:
    def fill_distance(x: float, y: float) -> float:
        return rounded_rect_sdf(x, y, cx, cy, w, h, r)

    if fill[3] > 0:
        fill_sdf(cx - w / 2 - 2, cy - h / 2 - 2, cx + w / 2 + 2, cy + h / 2 + 2, fill_distance, lambda _x, _y: fill)

    if stroke[3] <= 0 or stroke_width <= 0:
        return

    def stroke_distance(x: float, y: float) -> float:
        d = rounded_rect_sdf(x, y, cx, cy, w, h, r)
        return max(d, -d - stroke_width)

    fill_sdf(
        cx - w / 2 - 3,
        cy - h / 2 - 3,
        cx + w / 2 + 3,
        cy + h / 2 + 3,
        stroke_distance,
        lambda _x, _y: stroke,
    )


def distance_to_segment(px: float, py: float, a: Point, b: Point) -> float:
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        return math.hypot(px - ax, py - ay)
    t = clamp(((px - ax) * dx + (py - ay) * dy) / length_sq)
    x, y = ax + t * dx, ay + t * dy
    return math.hypot(px - x, py - y)


def draw_line(points: Iterable[Point], radius: float, color: Color) -> None:
    pts = list(points)
    for a, b in zip(pts, pts[1:]):
        x0, y0 = min(a[0], b[0]) - radius - 2, min(a[1], b[1]) - radius - 2
        x1, y1 = max(a[0], b[0]) + radius + 2, max(a[1], b[1]) + radius + 2

        def distance_at(x: float, y: float) -> float:
            return distance_to_segment(x, y, a, b) - radius

        fill_sdf(x0, y0, x1, y1, distance_at, lambda _x, _y: color)


def png_chunk(name: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data) & 0xFFFFFFFF)


def downsample_2x() -> bytearray:
    out = bytearray(SIZE * SIZE * 4)
    for y in range(SIZE):
        for x in range(SIZE):
            sum_a = 0
            sum_r = 0
            sum_g = 0
            sum_b = 0
            for yy in (y * 2, y * 2 + 1):
                for xx in (x * 2, x * 2 + 1):
                    i = (yy * W + xx) * 4
                    a = pixels[i + 3]
                    sum_a += a
                    sum_r += pixels[i] * a
                    sum_g += pixels[i + 1] * a
                    sum_b += pixels[i + 2] * a
            o = (y * SIZE + x) * 4
            avg_a = round(sum_a / 4)
            out[o + 3] = avg_a
            if sum_a:
                out[o] = round(sum_r / sum_a)
                out[o + 1] = round(sum_g / sum_a)
                out[o + 2] = round(sum_b / sum_a)
    return out


def write_png(path: str, width: int, height: int, rgba: bytearray) -> None:
    raw = bytearray()
    row_bytes = width * 4
    for y in range(height):
        raw.append(0)
        start = y * row_bytes
        raw.extend(rgba[start : start + row_bytes])

    with open(path, "wb") as file:
        file.write(b"\x89PNG\r\n\x1a\n")
        file.write(png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)))
        file.write(png_chunk(b"IDAT", zlib.compress(bytes(raw), 9)))
        file.write(png_chunk(b"IEND", b""))


def draw_mark() -> None:
    rounded_rect(px(16), px(16), 32 * UNIT, 32 * UNIT, 9 * UNIT, TILE, FRAME, 2 * UNIT)

    corner = [(18 + 4 * math.sin(t * math.pi / 2 / 12), 15 - 4 * math.cos(t * math.pi / 2 / 12)) for t in range(13)]
    path = [(13, 11), (18, 11), *corner, (22, 18)]
    draw_line([(px(x), px(y)) for x, y in path], 1.5 * UNIT, LINK)

    rounded_rect(px(10), px(11), 8 * UNIT, 8 * UNIT, 2 * UNIT, NODE_A, NONE, 0)
    rounded_rect(px(22), px(21), 8 * UNIT, 8 * UNIT, 2 * UNIT, NODE_B, NONE, 0)


def main() -> None:
    os.makedirs("build", exist_ok=True)
    draw_mark()

    icon = downsample_2x()
    write_png("build/icon.png", SIZE, SIZE, icon)
    write_png("build/icon-source.png", SIZE, SIZE, icon)
    print("Wrote build/icon.png and build/icon-source.png")


if __name__ == "__main__":
    main()
