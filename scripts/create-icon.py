#!/usr/bin/env python3
"""
Create the desktop app icon: the linked-nodes SystemDesignPartner mark.
"""

from __future__ import annotations

import math
import os
import re
import struct
import xml.etree.ElementTree as ET
import zlib
from typing import Callable, Iterable

SIZE = 1024
SCALE = 2
W = SIZE * SCALE
H = SIZE * SCALE

pixels = bytearray(W * H * 4)

Color = tuple[int, int, int, int]
Point = tuple[float, float]

# The mark is read from the 32-unit master docs/logo.svg and centered in a 40-unit
# frame so the desktop icon keeps transparent padding on every platform.
MASTER = os.path.join(os.path.dirname(__file__), "..", "docs", "logo.svg")
UNIT = SIZE / 40
NONE: Color = (0, 0, 0, 0)
PAD = 4


def px(v: float) -> float:
    return (v + PAD) * UNIT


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


def parse_color(value: str) -> Color:
    h = value.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)


def flatten_path(d: str) -> list[Point]:
    """Polyline for the logo master's path: absolute M, then relative h/v and circular `a r r 0 0 1 dx dy` arcs."""
    tokens = re.findall(r"[A-Za-z]|-?\d*\.?\d+", d)
    if "".join(tokens) != re.sub(r"[\s,]", "", d):
        raise ValueError(f"unsupported path data: {d!r}")
    pts: list[Point] = []
    x = y = 0.0
    i = 0
    while i < len(tokens):
        cmd = tokens[i]
        i += 1
        if cmd == "M":
            x, y = float(tokens[i]), float(tokens[i + 1])
            i += 2
            pts.append((x, y))
        elif cmd == "h":
            x += float(tokens[i])
            i += 1
            pts.append((x, y))
        elif cmd == "v":
            y += float(tokens[i])
            i += 1
            pts.append((x, y))
        elif cmd == "a":
            rx, ry, rot, large, sweep = (float(t) for t in tokens[i : i + 5])
            if rx != ry or rot != 0 or large != 0 or sweep != 1:
                raise ValueError(f"unsupported arc in path: {d!r}")
            r = rx
            dx, dy = float(tokens[i + 5]), float(tokens[i + 6])
            i += 7
            x1, y1 = x + dx, y + dy
            mx, my = (x + x1) / 2, (y + y1) / 2
            half = math.hypot(dx, dy) / 2
            if half == 0 or half >= r:
                raise ValueError(f"unsupported arc in path: {d!r}")
            h = math.sqrt(r * r - half * half)
            ux, uy = -dy / (2 * half), dx / (2 * half)
            for sign in (1, -1):
                cx, cy = mx + sign * h * ux, my + sign * h * uy
                a0 = math.atan2(y - cy, x - cx)
                a1 = math.atan2(y1 - cy, x1 - cx)
                delta = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
                if delta > 0:
                    break
            pts.extend(
                (cx + r * math.cos(a0 + delta * t / 16), cy + r * math.sin(a0 + delta * t / 16)) for t in range(1, 17)
            )
            x, y = x1, y1
        else:
            raise ValueError(f"unsupported path command {cmd!r} in {d!r}")
    return pts


PRESENTATION_ATTRS = {"fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "opacity", "transform", "style", "class"}

SUPPORTED_ATTRS = {
    "rect": {"x", "y", "width", "height", "rx", "fill", "stroke", "stroke-width"},
    "path": {"d", "fill", "stroke", "stroke-width", "stroke-linecap"},
}


def draw_mark() -> None:
    root = ET.parse(MASTER).getroot()
    # PAD and UNIT assume a 32-unit master, and inherited presentation attributes would change every shape.
    if root.get("viewBox") != "0 0 32 32":
        raise ValueError(f"{MASTER} must have viewBox '0 0 32 32'")
    inherited = set(root.attrib) & PRESENTATION_ATTRS
    if inherited:
        raise ValueError(f"unsupported presentation attributes {sorted(inherited)} on the root of {MASTER}")
    for el in root:
        tag = el.tag.split("}")[1]
        if tag not in SUPPORTED_ATTRS:
            raise ValueError(f"unsupported element <{tag}> in {MASTER}")
        unsupported = set(el.attrib) - SUPPORTED_ATTRS[tag]
        if unsupported:
            raise ValueError(f"unsupported attributes {sorted(unsupported)} on <{tag}> in {MASTER}")
        # SVG defaults (black fill, 1-unit stroke) differ from this reader's, so require both explicitly.
        if el.get("fill") is None or (el.get("stroke") is not None and el.get("stroke-width") is None):
            raise ValueError(f"<{tag}> needs an explicit fill, and a stroke-width beside any stroke")
        if tag == "path" and (el.get("fill") != "none" or el.get("stroke-linecap") != "round"):
            raise ValueError("path must be an unfilled round-capped stroke")
        fill = el.get("fill", "none")
        stroke = el.get("stroke", "none")
        sw = float(el.get("stroke-width", "0"))
        if tag == "rect":
            x, y, w, h = (float(el.get(k)) for k in ("x", "y", "width", "height"))
            rx = float(el.get("rx", "0"))
            # SVG strokes straddle the edge; rounded_rect strokes inward from the outer edge.
            rounded_rect(
                px(x + w / 2),
                px(y + h / 2),
                (w + sw) * UNIT,
                (h + sw) * UNIT,
                (rx + sw / 2) * UNIT,
                parse_color(fill) if fill != "none" else NONE,
                parse_color(stroke) if stroke != "none" else NONE,
                sw * UNIT,
            )
        else:
            draw_line([(px(a), px(b)) for a, b in flatten_path(el.get("d"))], sw / 2 * UNIT, parse_color(stroke))


def main() -> None:
    os.makedirs("build", exist_ok=True)
    draw_mark()

    icon = downsample_2x()
    write_png("build/icon.png", SIZE, SIZE, icon)
    write_png("build/icon-source.png", SIZE, SIZE, icon)
    print("Wrote build/icon.png and build/icon-source.png")


if __name__ == "__main__":
    main()
