#!/usr/bin/env python3
"""
Create the desktop app icon: the linked-nodes SystemDesignPartner mark.
"""

from __future__ import annotations

import math
import os
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zlib
from typing import Callable, Iterable, Optional

SIZE = 1024
SCALE = 2
W = SIZE * SCALE
H = SIZE * SCALE

pixels = bytearray(W * H * 4)

Color = tuple[int, int, int, int]
Point = tuple[float, float]
Paint = Callable[[float, float], Color]

# The mark is read from the 32-unit master docs/logo.svg and centered in a 40-unit
# frame so the desktop icon keeps transparent padding on every platform.
MASTER = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "docs", "logo.svg")
UNIT = SIZE / 40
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
        # Sample at the sub-pixel centre; sampling its corner shifts the whole mark by a quarter pixel.
        y = (yy + 0.5) / SCALE
        for xx in range(bx0, bx1):
            x = (xx + 0.5) / SCALE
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
    fill: Optional[Paint],
    stroke: Optional[Paint],
    stroke_width: float,
) -> None:
    def fill_distance(x: float, y: float) -> float:
        return rounded_rect_sdf(x, y, cx, cy, w, h, r)

    if fill is not None:
        fill_sdf(cx - w / 2 - 2, cy - h / 2 - 2, cx + w / 2 + 2, cy + h / 2 + 2, fill_distance, fill)

    if stroke is None or stroke_width <= 0:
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
        stroke,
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


def draw_line(points: Iterable[Point], radius: float, paint: Paint) -> None:
    pts = list(points)
    for a, b in zip(pts, pts[1:]):
        x0, y0 = min(a[0], b[0]) - radius - 2, min(a[1], b[1]) - radius - 2
        x1, y1 = max(a[0], b[0]) + radius + 2, max(a[1], b[1]) + radius + 2

        def distance_at(x: float, y: float) -> float:
            return distance_to_segment(x, y, a, b) - radius

        fill_sdf(x0, y0, x1, y1, distance_at, paint)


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
    # 4- and 8-digit hex carry alpha, which this reader does not draw.
    if not re.fullmatch(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})", value):
        raise ValueError(f"unsupported color {value!r}: use #rgb or #rrggbb")
    h = value[1:]
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)


def flatten_path(d: str) -> list[Point]:
    """Polyline for the logo master's path: M, L/l, relative h/v, and circular `a r r 0 0 1 dx dy` arcs."""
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
        elif cmd == "L":
            x, y = float(tokens[i]), float(tokens[i + 1])
            i += 2
            pts.append((x, y))
        elif cmd == "l":
            x += float(tokens[i])
            y += float(tokens[i + 1])
            i += 2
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


SVG_NS = "{http://www.w3.org/2000/svg}"

GRADIENT_ATTRS = {"id", "gradientUnits", "x1", "y1", "x2", "y2"}
STOP_ATTRS = {"offset", "stop-color"}


def local_name(el: ET.Element) -> str:
    if not el.tag.startswith(SVG_NS):
        raise ValueError(f"unsupported element {el.tag!r}")
    return el.tag[len(SVG_NS) :]


def parse_number(value: str, what: str) -> float:
    if not re.fullmatch(r"-?(?:\d+\.?\d*|\.\d+)", value):
        raise ValueError(f"{what} must be a plain number, got {value!r}")
    return float(value)


def parse_gradient(el: ET.Element) -> Callable[[float, float], Color]:
    """A <linearGradient> in user space (logo units), drawn as a browser does: sRGB stops, pad spread.

    Anything that would change the result in a browser but is not modelled here is refused.
    """
    unsupported = set(el.attrib) - GRADIENT_ATTRS
    if unsupported:
        raise ValueError(f"unsupported attributes {sorted(unsupported)} on <linearGradient>")
    if el.get("gradientUnits") != "userSpaceOnUse":
        raise ValueError('<linearGradient> needs gradientUnits="userSpaceOnUse"')
    x1, y1, x2, y2 = (parse_number(el.get(k, ""), k) for k in ("x1", "y1", "x2", "y2"))
    stops: list[tuple[float, Color]] = []
    for stop in el:
        if local_name(stop) != "stop":
            raise ValueError("<linearGradient> may only contain <stop>")
        unsupported = set(stop.attrib) - STOP_ATTRS
        if unsupported or len(stop):
            raise ValueError(f"unsupported content on <stop>: {sorted(unsupported)}")
        offset = parse_number(stop.get("offset", ""), "offset")
        # Equal offsets make a hard stop, whose colour at the shared offset this reader does not model.
        if not 0 <= offset <= 1 or (stops and offset <= stops[-1][0]):
            raise ValueError("stop offsets must be 0..1 and strictly increase")
        stops.append((offset, parse_color(stop.get("stop-color", ""))))
    if len(stops) < 2:
        raise ValueError("<linearGradient> needs at least two stops")
    dx, dy = x2 - x1, y2 - y1
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        raise ValueError("<linearGradient> vector must not be zero length")

    def color_at(u: float, v: float) -> Color:
        t = clamp(((u - x1) * dx + (v - y1) * dy) / length_sq)
        if t <= stops[0][0]:
            return stops[0][1]
        for (o0, c0), (o1, c1) in zip(stops, stops[1:]):
            if t <= o1:
                f = 0.0 if o1 == o0 else (t - o0) / (o1 - o0)
                return tuple(round(a + (b - a) * f) for a, b in zip(c0, c1))  # type: ignore[return-value]
        return stops[-1][1]

    return color_at


def parse_gradients(root: ET.Element) -> dict[str, Callable[[float, float], Color]]:
    gradients: dict[str, Callable[[float, float], Color]] = {}
    for defs in root.findall(SVG_NS + "defs"):
        if defs.attrib:
            raise ValueError("<defs> takes no attributes")
        for el in defs:
            if local_name(el) != "linearGradient":
                raise ValueError(f"unsupported <{local_name(el)}> in <defs>")
            gid = el.get("id")
            if not gid or gid in gradients:
                raise ValueError("<linearGradient> needs a unique id")
            gradients[gid] = parse_gradient(el)
    return gradients


def parse_paint(value: str, gradients: dict[str, Callable[[float, float], Color]]) -> Optional[Paint]:
    """Paint in icon pixels: a flat hex color, a url(#id) gradient, or None for 'none'."""
    if value == "none":
        return None
    match = re.fullmatch(r"url\(#([^)\s]+)\)", value)
    if match:
        if match.group(1) not in gradients:
            raise ValueError(f"unknown gradient {value!r}")
        gradient = gradients[match.group(1)]
        return lambda x, y: gradient(x / UNIT - PAD, y / UNIT - PAD)
    color = parse_color(value)
    return lambda _x, _y: color


# Root attributes this reader does not model (fill, color-interpolation, transform, style...) can change how
# the whole graphic renders, by inheritance or, for transform, by acting on all of it.
ROOT_ATTRS = {"viewBox", "width", "height", "role", "aria-label"}

SUPPORTED_ATTRS = {
    "rect": {"x", "y", "width", "height", "rx", "fill", "stroke", "stroke-width"},
    "path": {"d", "fill", "stroke", "stroke-width", "stroke-linecap"},
}


def draw_mark() -> None:
    root = ET.parse(MASTER).getroot()
    # PAD and UNIT assume a 32-unit master.
    if root.get("viewBox") != "0 0 32 32":
        raise ValueError(f"{MASTER} must have viewBox '0 0 32 32'")
    unsupported_root = set(root.attrib) - ROOT_ATTRS
    if unsupported_root:
        raise ValueError(f"unsupported attributes {sorted(unsupported_root)} on the root of {MASTER}")
    gradients = parse_gradients(root)
    for el in root:
        tag = local_name(el)
        if tag == "defs":
            continue
        if tag not in SUPPORTED_ATTRS:
            raise ValueError(f"unsupported element <{tag}> in {MASTER}")
        if len(el):
            raise ValueError(f"unsupported child elements inside <{tag}> in {MASTER}")
        unsupported = set(el.attrib) - SUPPORTED_ATTRS[tag]
        if unsupported:
            raise ValueError(f"unsupported attributes {sorted(unsupported)} on <{tag}> in {MASTER}")
        # SVG defaults (black fill, 1-unit stroke) differ from this reader's, so require both explicitly.
        if el.get("fill") is None or (el.get("stroke") is not None and el.get("stroke-width") is None):
            raise ValueError(f"<{tag}> needs an explicit fill, and a stroke-width beside any stroke")
        if tag == "path" and (el.get("fill") != "none" or el.get("stroke-linecap") != "round"):
            raise ValueError("path must be an unfilled round-capped stroke")
        fill = parse_paint(el.get("fill", "none"), gradients)
        stroke = parse_paint(el.get("stroke", "none"), gradients)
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
                fill,
                stroke,
                sw * UNIT,
            )
        else:
            if stroke is None:
                raise ValueError("path must be stroked")
            draw_line([(px(a), px(b)) for a, b in flatten_path(el.get("d"))], sw / 2 * UNIT, stroke)


def main() -> None:
    os.makedirs("build", exist_ok=True)
    draw_mark()

    icon = downsample_2x()
    write_png("build/icon.png", SIZE, SIZE, icon)
    write_png("build/icon-source.png", SIZE, SIZE, icon)
    print("Wrote build/icon.png and build/icon-source.png")


if __name__ == "__main__":
    main()
