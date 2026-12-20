#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Original main tree illustration for Christmas Tree — 800x1000, transparent
background, four feathery fir tiers built from overlapping boughs, warm fairy
lights, a fine gold ribbon, an antique wooden tub with a crimson bow, and a
faceted topper star.

Crown envelope is tuned to cover the 48 ornament slots from
packages/core/src/ornaments.ts (rows y=28%..84%) with 4-7% margin each side,
including the leaf tips of the needle fringes.

Run:  python design/art-src/gen_tree.py [--out path]
"""
from __future__ import annotations

import argparse
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "design" / "artisan" / "tree.svg"
CX = 400.0
SEED = 20261225


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def n(v: float) -> str:
    s = f"{v:.1f}"
    if s.endswith(".0"):
        s = s[:-2]
    return "0" if s == "-0" else s


def Q(v: float) -> str:
    return str(round(v))


def P(x: float, y: float) -> str:
    """Integer path coordinate (compact; illustration is 800x1000)."""
    return f"{round(x)} {round(y)}"


def lerp_pts(pts: list[tuple[float, float]], x: float) -> float:
    if x <= pts[0][0]:
        return pts[0][1]
    if x >= pts[-1][0]:
        return pts[-1][1]
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * ((x - x0) / (x1 - x0))
    return pts[-1][1]


def bez(p0, c1, c2, p3, t):
    u = 1 - t
    a, b, c, d = u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t
    return (a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1])


def bez_tan(p0, c1, c2, p3, t):
    u = 1 - t
    return (
        3 * u * u * (c1[0] - p0[0]) + 6 * u * t * (c2[0] - c1[0]) + 3 * t * t * (p3[0] - c2[0]),
        3 * u * u * (c1[1] - p0[1]) + 6 * u * t * (c2[1] - c1[1]) + 3 * t * t * (p3[1] - c2[1]),
    )


def norm(v):
    l = math.hypot(*v) or 1.0
    return (v[0] / l, v[1] / l)


def smooth_closed(pts: list[tuple[float, float]]) -> str:
    m = len(pts)
    d = [f"M{P(*pts[0])}"]
    for i in range(m):
        p0, p1, p2, p3 = pts[(i - 1) % m], pts[i], pts[(i + 1) % m], pts[(i + 2) % m]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6.0, p1[1] + (p2[1] - p0[1]) / 6.0)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6.0, p2[1] - (p3[1] - p1[1]) / 6.0)
        d.append(f"C{P(*c1)} {P(*c2)} {P(*p2)}")
    d.append("Z")
    return "".join(d)


def smooth_open(pts: list[tuple[float, float]]) -> str:
    if len(pts) < 2:
        return ""
    d = [f"M{P(*pts[0])}"]
    m = len(pts)
    for i in range(m - 1):
        p0, p1, p2, p3 = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(m - 1, i + 2)]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6.0, p1[1] + (p2[1] - p0[1]) / 6.0)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6.0, p2[1] - (p3[1] - p1[1]) / 6.0)
        d.append(f"C{P(*c1)} {P(*c2)} {P(*p2)}")
    return "".join(d)


def polyline(pts) -> str:
    if not pts:
        return ""
    return "M" + "L".join(P(*p) for p in pts)


def nseg(x: float, y: float, ex: float, ey: float) -> str:
    """Compact needle stroke: absolute origin + relative delta."""
    return f"M{round(x)} {round(y)}l{round(ex - x)} {round(ey - y)}"


def sparkle(cx: float, cy: float, r: float, fill: str = "#fff6dd", opacity: float = 0.9, rot: float = 0.0) -> str:
    q = r * 0.14
    tr = f' transform="rotate({n(rot)} {n(cx)} {n(cy)})"' if rot else ""
    return (
        f'<path d="M{n(cx)} {n(cy - r)}Q{n(cx + q)} {n(cy - q)} {n(cx + r)} {n(cy)}'
        f'Q{n(cx + q)} {n(cy + q)} {n(cx)} {n(cy + r)}'
        f'Q{n(cx - q)} {n(cy + q)} {n(cx - r)} {n(cy)}'
        f'Q{n(cx - q)} {n(cy - q)} {n(cx)} {n(cy - r)}Z" fill="{fill}" opacity="{n(opacity)}"{tr}/>'
    )


# ---------------------------------------------------------------------------
# silhouette envelope (half-width from x=400) and tiers
# ---------------------------------------------------------------------------
ENVELOPE = [
    (150, 0), (165, 20), (185, 42), (210, 64), (235, 84), (260, 102),
    (280, 118), (300, 136), (320, 150), (340, 157), (358, 162),
    (375, 166), (395, 184), (420, 203), (450, 219), (470, 232), (495, 241),
    (515, 238), (535, 222), (548, 224), (560, 253), (578, 263), (600, 270),
    (630, 273), (660, 272), (680, 258), (700, 284), (725, 298), (750, 307),
    (780, 318), (810, 326), (840, 331), (860, 333), (880, 320), (892, 220),
]


def env(y: float) -> float:
    return lerp_pts(ENVELOPE, y)


TIERS = [
    {
        "name": "1", "root_y": 164, "spread": 0.30, "w0": (15, 21), "teeth": (3, 6),
        "tips": [(112, 278), (140, 306), (157, 338), (160, 358), (146, 378), (112, 393), (64, 402)],
        "center": 407, "needle": 0.85,
    },
    {
        "name": "2", "root_y": 294, "spread": 0.34, "w0": (21, 28), "teeth": (4, 8),
        "tips": [(162, 374), (195, 406), (220, 438), (233, 468), (240, 496), (228, 520), (194, 538), (140, 552)],
        "center": 562, "needle": 1.0,
    },
    {
        "name": "3", "root_y": 442, "spread": 0.32, "w0": (27, 35), "teeth": (5, 10),
        "tips": [(150, 500), (200, 527), (238, 550), (258, 575), (268, 600), (272, 630), (270, 657), (252, 678), (220, 695), (170, 710), (100, 720)],
        "center": 727, "needle": 1.15,
    },
    {
        "name": "4", "root_y": 594, "spread": 0.31, "w0": (33, 43), "teeth": (6, 12),
        "tips": [(190, 660), (240, 682), (280, 702), (297, 728), (310, 758), (320, 790), (327, 820), (331, 848), (331, 862), (320, 874), (288, 880), (238, 882), (168, 882)],
        "center": 884, "needle": 1.25,
    },
]


# ---------------------------------------------------------------------------
# boughs
# ---------------------------------------------------------------------------
PROFILE = [(0.0, 0.40), (0.14, 0.72), (0.32, 0.95), (0.5, 1.0), (0.68, 0.9), (0.82, 0.64), (0.93, 0.32), (1.0, 0.06)]


def prof(t: float) -> float:
    return lerp_pts(PROFILE, t)


def bough_geo(root, tip, arch: float = 1.0):
    rx, ry = root
    tx, ty = tip
    dx, dy = tx - rx, ty - ry
    p0 = (rx, ry)
    c1 = (rx + dx * 0.26, ry + dy * 0.14 - 9.0 * arch)
    c2 = (rx + dx * 0.74, ry + dy * 0.74 - 14.0 * arch)
    p3 = (tx, ty)
    return (lambda t: bez(p0, c1, c2, p3, t)), (lambda t: norm(bez_tan(p0, c1, c2, p3, t)))


def bough_fill(root, tip, w0: float, rng: random.Random, tooth_hi: float, tooth_lo: float, arch: float, spike: float, steps: int = 7):
    spine, tangent = bough_geo(root, tip, arch)
    upper, lower = [], []
    for i in range(steps + 1):
        t = i / steps
        c = spine(t)
        tx, ty = tangent(t)
        nx, ny = -ty, tx
        w = w0 * prof(t)
        a = (c[0] - nx * w, c[1] - ny * w)
        b = (c[0] + nx * w, c[1] + ny * w)
        if a[1] <= b[1]:
            upper.append(a)
            lower.append(b)
        else:
            upper.append(b)
            lower.append(a)

    def serrate(edge, tooth, t_off):
        pts = []
        for i, e in enumerate(edge):
            pts.append(e)
            if i == steps:
                continue
            t = (i + t_off) / steps
            c = spine(t)
            tx, ty = tangent(t)
            nx, ny = -ty, tx
            w = w0 * prof(t)
            # outer vector for this edge
            vx, vy = norm((e[0] - c[0], e[1] - c[1]))
            ln = tooth * (0.5 + 0.75 * rng.random()) * (1.0 - 0.35 * t)
            pts.append((e[0] + vx * ln + tx * ln * 0.45, e[1] + vy * ln + ty * ln * 0.45))
        return pts

    up_pts = serrate(upper, tooth_hi, 0.46)
    lo_pts = serrate(lower, tooth_lo, 0.5)
    tx, ty = tangent(1.0)
    tipx, tipy = spine(1.0)
    spike_pt = (tipx + tx * spike, tipy + ty * spike)
    pts = up_pts + [spike_pt] + list(reversed(lo_pts))
    d = "M" + "L".join(P(*p) for p in pts) + "Z"
    return d, spine, tangent, upper, lower


def bough_edge_pts(spine, tangent, w0: float, offset: float, t0: float = 0.08, t1: float = 0.9, steps: int = 4):
    """Points along the upper edge of a bough at a fraction of the half width."""
    pts = []
    for i in range(steps + 1):
        t = t0 + (t1 - t0) * i / steps
        c = spine(t)
        tx, ty = tangent(t)
        nx, ny = -ty, tx
        w = w0 * prof(t) * offset
        a = (c[0] - nx * w, c[1] - ny * w)
        b = (c[0] + nx * w, c[1] + ny * w)
        pts.append(a if a[1] <= b[1] else b)
    return pts


# ---------------------------------------------------------------------------
# main build
# ---------------------------------------------------------------------------
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args()
    out_path = Path(args.out)
    rng = random.Random(SEED)
    out: list[str] = []

    # ================================================================== defs
    out.append(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" width="800" height="1000" fill="none">'
        '<title>挂满暖灯与祝福的圣诞树</title>'
        "<defs>"
        '<radialGradient id="aura" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#f6d89b" stop-opacity=".24"/>'
        '<stop offset=".45" stop-color="#ecc27a" stop-opacity=".12"/>'
        '<stop offset="1" stop-color="#ecc27a" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="auraGreen" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#3a7a60" stop-opacity=".34"/>'
        '<stop offset=".55" stop-color="#20503f" stop-opacity=".18"/>'
        '<stop offset="1" stop-color="#20503f" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="starGlow" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#fff8e2" stop-opacity=".95"/>'
        '<stop offset=".28" stop-color="#ffe9b8" stop-opacity=".6"/>'
        '<stop offset=".52" stop-color="#f6d89b" stop-opacity=".28"/>'
        '<stop offset=".78" stop-color="#ecc27a" stop-opacity=".09"/>'
        '<stop offset="1" stop-color="#ecc27a" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="bulbGlow" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#fff6d9" stop-opacity=".95"/>'
        '<stop offset=".24" stop-color="#ffe2a4" stop-opacity=".64"/>'
        '<stop offset=".52" stop-color="#f7c878" stop-opacity=".25"/>'
        '<stop offset=".8" stop-color="#eeb65f" stop-opacity=".07"/>'
        '<stop offset="1" stop-color="#eeb65f" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="bulb" cx=".42" cy=".38" r=".65">'
        '<stop offset="0" stop-color="#fffdf4"/><stop offset=".5" stop-color="#ffe9b9"/>'
        '<stop offset="1" stop-color="#f3bd6c"/></radialGradient>'
        '<radialGradient id="groundWarm" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#f6d89b" stop-opacity=".22"/>'
        '<stop offset=".55" stop-color="#dfae5c" stop-opacity=".09"/>'
        '<stop offset="1" stop-color="#dfae5c" stop-opacity="0"/></radialGradient>'
        # bough gradients (top-lit, cool deep shadows)
        '<linearGradient id="b1" gradientUnits="userSpaceOnUse" x1="400" y1="150" x2="400" y2="900">'
        '<stop offset="0" stop-color="#6aa37c"/><stop offset=".18" stop-color="#4d8a69"/>'
        '<stop offset=".4" stop-color="#357257"/><stop offset=".62" stop-color="#235a44"/>'
        '<stop offset=".82" stop-color="#174233"/><stop offset="1" stop-color="#0e2f25"/></linearGradient>'
        '<linearGradient id="b2" gradientUnits="userSpaceOnUse" x1="400" y1="150" x2="400" y2="900">'
        '<stop offset="0" stop-color="#4e8b6b"/><stop offset=".18" stop-color="#3c7a5d"/>'
        '<stop offset=".4" stop-color="#2c654d"/><stop offset=".62" stop-color="#1d4f3c"/>'
        '<stop offset=".82" stop-color="#143b2e"/><stop offset="1" stop-color="#0b2a21"/></linearGradient>'
        '<linearGradient id="b3" gradientUnits="userSpaceOnUse" x1="400" y1="150" x2="400" y2="900">'
        '<stop offset="0" stop-color="#3a765a"/><stop offset=".18" stop-color="#2e684f"/>'
        '<stop offset=".4" stop-color="#225841"/><stop offset=".62" stop-color="#184534"/>'
        '<stop offset=".82" stop-color="#103629"/><stop offset="1" stop-color="#08231c"/></linearGradient>'
        '<linearGradient id="b4" gradientUnits="userSpaceOnUse" x1="400" y1="150" x2="400" y2="900">'
        '<stop offset="0" stop-color="#235445"/><stop offset=".4" stop-color="#1a4436"/>'
        '<stop offset=".7" stop-color="#12362b"/><stop offset="1" stop-color="#071d17"/></linearGradient>'
        # tier backing (deep shadow, sits just inside the bough tips)
        '<linearGradient id="core4" gradientUnits="userSpaceOnUse" x1="400" y1="600" x2="400" y2="900">'
        '<stop offset="0" stop-color="#0e2c23"/><stop offset=".5" stop-color="#081e18"/><stop offset="1" stop-color="#04120e"/></linearGradient>'
        '<linearGradient id="core3" gradientUnits="userSpaceOnUse" x1="400" y1="450" x2="400" y2="740">'
        '<stop offset="0" stop-color="#103327"/><stop offset=".55" stop-color="#0a261e"/><stop offset="1" stop-color="#051611"/></linearGradient>'
        '<linearGradient id="core2" gradientUnits="userSpaceOnUse" x1="400" y1="300" x2="400" y2="580">'
        '<stop offset="0" stop-color="#143b2e"/><stop offset=".55" stop-color="#0c2a22"/><stop offset="1" stop-color="#061a14"/></linearGradient>'
        '<linearGradient id="core1" gradientUnits="userSpaceOnUse" x1="400" y1="160" x2="400" y2="420">'
        '<stop offset="0" stop-color="#174233"/><stop offset=".55" stop-color="#0d2e24"/><stop offset="1" stop-color="#071b15"/></linearGradient>'
        # star
        '<radialGradient id="starBase" cx=".42" cy=".3" r=".85">'
        '<stop offset="0" stop-color="#fffdf4"/><stop offset=".32" stop-color="#fbe8bf"/>'
        '<stop offset=".6" stop-color="#efc079"/><stop offset=".82" stop-color="#d19b49"/>'
        '<stop offset="1" stop-color="#a9782e"/></radialGradient>'
        '<radialGradient id="starCore" cx=".45" cy=".34" r=".8">'
        '<stop offset="0" stop-color="#fffef8"/><stop offset=".45" stop-color="#fff2cf"/>'
        '<stop offset="1" stop-color="#f2cd8c"/></radialGradient>'
        # ribbon, wood, brass, crimson
        '<linearGradient id="ribbonGold" gradientUnits="userSpaceOnUse" x1="0" y1="180" x2="0" y2="880">'
        '<stop offset="0" stop-color="#fff3d2"/><stop offset=".25" stop-color="#f6d89b"/>'
        '<stop offset=".55" stop-color="#e5b566"/><stop offset=".8" stop-color="#c9984b"/>'
        '<stop offset="1" stop-color="#a9782e"/></linearGradient>'
        '<linearGradient id="goldFoil" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#fff5da"/><stop offset=".28" stop-color="#f6d89b"/>'
        '<stop offset=".56" stop-color="#dfae5c"/><stop offset=".8" stop-color="#b9863a"/>'
        '<stop offset="1" stop-color="#8f6428"/></linearGradient>'
        '<linearGradient id="trunk" x1="0" y1="0" x2="1" y2="0">'
        '<stop offset="0" stop-color="#7a5732"/><stop offset=".26" stop-color="#523823"/>'
        '<stop offset=".62" stop-color="#2e1e13"/><stop offset="1" stop-color="#150d08"/></linearGradient>'
        '<linearGradient id="pot" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#64482b"/><stop offset=".22" stop-color="#47301c"/>'
        '<stop offset=".55" stop-color="#2f1f12"/><stop offset=".82" stop-color="#1d120b"/>'
        '<stop offset="1" stop-color="#0f0906"/></linearGradient>'
        '<linearGradient id="brass" x1="0" y1="0" x2="1" y2=".6">'
        '<stop offset="0" stop-color="#fff4d8"/><stop offset=".18" stop-color="#f3cd85"/>'
        '<stop offset=".42" stop-color="#dfae5c"/><stop offset=".68" stop-color="#b07f36"/>'
        '<stop offset=".86" stop-color="#8a5f27"/><stop offset="1" stop-color="#5e3f19"/></linearGradient>'
        '<linearGradient id="crimson" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#f8a795"/><stop offset=".28" stop-color="#e37c6e"/>'
        '<stop offset=".56" stop-color="#c64a3f"/><stop offset=".82" stop-color="#a03931"/>'
        '<stop offset="1" stop-color="#7e2a25"/></linearGradient>'
        '<linearGradient id="crimsonDark" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#c64a3f"/><stop offset=".5" stop-color="#98362f"/>'
        '<stop offset="1" stop-color="#68211d"/></linearGradient>'
        '<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>'
        '<filter id="soft3" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3"/></filter>'
        "</defs>"
    )

    # =========================================================== atmosphere
    out.append('<g id="atmosphere">')
    out.append('<ellipse cx="400" cy="300" rx="390" ry="400" fill="url(#aura)"/>')
    out.append('<ellipse cx="400" cy="640" rx="420" ry="360" fill="url(#auraGreen)"/>')
    out.append('<ellipse cx="400" cy="962" rx="300" ry="58" fill="url(#groundWarm)"/>')
    out.append('<ellipse cx="400" cy="976" rx="210" ry="24" fill="#03100c" opacity=".8" filter="url(#soft)"/>')
    # far-back bough silhouettes, adds depth at the edges
    out.append('<g fill="#08231c" opacity=".92">')
    out.append('<path d="M310 438C280 452 244 472 214 498C232 502 246 496 258 496C242 508 228 522 218 538C254 532 286 516 316 494Z"/>')
    out.append('<path d="M494 476C528 498 558 526 584 558C562 558 546 550 532 552C546 566 556 582 564 598C530 590 498 570 472 544Z"/>')
    out.append('<path d="M330 700C294 722 256 748 226 778C248 782 266 774 280 774C262 788 244 804 230 820C272 812 312 790 348 760Z"/>')
    out.append('<path d="M478 716C514 742 548 772 574 804C552 804 534 796 520 798C538 814 554 832 566 850C526 838 492 814 462 782Z"/>')
    out.append('</g>')
    out.append('<circle cx="400" cy="80" r="220" fill="url(#starGlow)" opacity=".8"/>')
    out.append('<circle cx="400" cy="80" r="122" fill="url(#starGlow)" opacity=".85"/>')
    out.append('</g>')

    # ================================================================ trunk
    out.append('<g id="trunk">')
    out.append('<path d="M371 846L429 846L434 908L366 908Z" fill="url(#trunk)"/>')
    out.append('<path d="M374 850C371 872 369 892 367 906" stroke="#d9a85c" stroke-width="2.6" opacity=".5" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M384 858C382 878 381 894 380 906M400 860C399 878 399 894 399 906M416 858C417 876 418 892 419 906" stroke="#1a0f09" stroke-width="1.8" opacity=".75" fill="none"/>')
    out.append('<path d="M392 866C391 882 390 896 390 906M408 868C409 882 409 896 410 906" stroke="#8a6338" stroke-width="1.3" opacity=".55" fill="none"/>')
    out.append('<path d="M392 880C400 883 408 883 414 880" stroke="#1a0f09" stroke-width="1.5" opacity=".55" fill="none"/>')
    out.append('</g>')

    # ======================================================== tier rendering
    def draw_tier(tier: dict, tier_index: int):
        name = tier["name"]
        root_y = tier["root_y"]
        tips = tier["tips"]
        center_y = tier["center"]
        spread = tier["spread"]
        wmin, wmax = tier["w0"]
        tooth_hi, tooth_lo = tier["teeth"]
        needle_amt = tier["needle"]

        left = [(CX - hw, y) for hw, y in tips]
        right = [(CX + hw, y) for hw, y in tips]

        # ---- outer tip contour (for shadow + backing)
        outer_pts = left + [(CX, center_y + 4)] + list(reversed(right))
        # shadow cast onto the tier below: contour shifted down, blurred
        shadow = [(x, y + 15) for x, y in outer_pts]
        out.append(f'<path d="{smooth_closed(shadow)}" fill="#02100c" opacity=".62" filter="url(#soft)"/>')

        # backing, 93% of the contour; boughs + needles extend to the real edge
        back = [(CX + (x - CX) * 0.93, y) for x, y in left]
        back += [(CX, center_y - 10)]
        back += [(CX + (x - CX) * 0.93, y) for x, y in reversed(right)]
        back += [(CX, root_y + 6)]
        out.append(f'<path d="{smooth_closed(back)}" fill="url(#core{name})"/>')

        # ---- collect boughs
        boughs = []
        for side in (-1, 1):
            for idx, (hw, ty) in enumerate(tips):
                # jitter: mostly outward so the envelope never shrinks
                thw = hw + rng.uniform(1.5, 6.5) if idx < len(tips) - 3 else hw + rng.uniform(-2, 3)
                ty2 = ty + rng.uniform(-3, 4)
                tx = CX + side * thw
                rx = CX + side * rng.uniform(5, 13) + rng.uniform(-3, 3)
                ry = root_y + (ty - tips[0][1]) * spread + rng.uniform(-5, 5)
                w0 = rng.uniform(wmin, wmax) * (0.9 + 0.14 * idx / max(1, len(tips) - 1))
                # gradient choice: alternate so neighbouring boughs separate
                if ty2 < 380:
                    pool = ["b1", "b1", "b2"]
                elif ty2 < 540:
                    pool = ["b1", "b2", "b2", "b3"]
                elif ty2 < 700:
                    pool = ["b2", "b2", "b3"]
                else:
                    pool = ["b2", "b3", "b3", "b4"]
                if side > 0 and len(pool) > 1:
                    variant = pool[(idx + 1) % len(pool)]
                else:
                    variant = pool[idx % len(pool)]
                boughs.append({"side": side, "idx": idx, "root": (rx, ry), "tip": (tx, ty2), "w0": w0, "variant": variant, "arch": rng.uniform(0.75, 1.25)})
        # center front boughs
        for ci in range(2):
            side = -1 if ci == 0 else 1
            tx = CX + side * rng.uniform(26, 58)
            ty2 = center_y - rng.uniform(1, 10)
            rx = CX + side * rng.uniform(3, 10)
            ry = root_y + (ty2 - tips[0][1]) * spread + rng.uniform(-4, 4)
            boughs.append({"side": side, "idx": 90 + ci, "root": (rx, ry), "tip": (tx, ty2), "w0": rng.uniform(wmin, wmax) * 0.94, "variant": "b3" if tier_index < 2 else "b4", "arch": rng.uniform(0.65, 1.0)})
        boughs.sort(key=lambda b: b["tip"][1] + (30 if b["idx"] > 90 else 0))
        center_bough = {"side": 0, "idx": 99, "root": (CX + rng.uniform(-3, 3), root_y + (center_y - tips[0][1]) * spread + 6), "tip": (CX + rng.uniform(-5, 5), center_y + rng.uniform(0, 3)), "w0": rng.uniform(wmin, wmax), "variant": "b3" if tier_index < 2 else "b4", "arch": rng.uniform(0.65, 0.9)}

        # ---- needle / form accumulators
        needles = {"dark": [], "mid": [], "light": [], "gold": [], "frost": []}
        under = []     # dark under-edge strokes
        band_lo = []   # broad soft light band (lit side)
        band_hi = []   # bright ridge

        for b in boughs + [center_bough]:
            root, tip, w0 = b["root"], b["tip"], b["w0"]
            d, spine, tangent, upper, lower = bough_fill(root, tip, w0, rng, tooth_hi, tooth_lo, b["arch"], rng.uniform(8, 13), steps=7)
            out.append(f'<path d="{d}" fill="url(#{b["variant"]})"/>')

            # soft form strokes: dark under-edge, broad light band (lit side), bright ridge
            under.append(polyline(bough_edge_pts(spine, tangent, w0, 0.82, t0=0.1, t1=0.93, steps=4)))
            ridge_pts = bough_edge_pts(spine, tangent, w0, 0.44, t0=0.08, t1=0.9, steps=5)
            if b["side"] <= 0:
                band_lo.append(polyline(bough_edge_pts(spine, tangent, w0, 0.72, t0=0.1, t1=0.86, steps=4)))
            band_hi.append(polyline(ridge_pts))

            # needle strokes along both edges, swept toward the tip
            for t in (0.18, 0.42, 0.68, 0.9):
                c = spine(t)
                tx, ty = tangent(t)
                nx, ny = -ty, tx
                w = w0 * prof(t)
                a = (c[0] - nx * w, c[1] - ny * w)
                bb = (c[0] + nx * w, c[1] + ny * w)
                up_pt, lo_pt = (a, bb) if a[1] <= bb[1] else (bb, a)
                for pt, is_up in ((up_pt, True), (lo_pt, False)):
                    count = 2 if (is_up and b["idx"] < 5) or (not is_up and b["idx"] < 3) else 1
                    for _j in range(count):
                        ox, oy = norm((pt[0] - c[0], pt[1] - c[1]))
                        vx, vy = ox * 0.82 + tx * 0.55, oy * 0.82 + ty * 0.55
                        ang = math.atan2(vy, vx) + rng.uniform(-0.27, 0.27)
                        ln = rng.uniform(14, 27) * (0.7 + 0.5 * prof(t)) * needle_amt * (0.86 if is_up else 1.1)
                        sx = pt[0] - ox * 2.5 + rng.uniform(-2, 2)
                        sy = pt[1] - oy * 2.5 + rng.uniform(-2, 2)
                        ex = sx + math.cos(ang) * ln
                        ey = sy + math.sin(ang) * ln
                        if is_up:
                            key = rng.choices(["light", "gold", "mid", "frost"], weights=[4, 2, 4, 1])[0]
                        else:
                            key = rng.choices(["mid", "dark", "light"], weights=[5, 3, 2])[0]
                        needles[key].append(nseg(sx, sy, ex, ey))

            # a few interior strokes break up the flat glaze of the bough
            for _j in range(2):
                t = rng.uniform(0.22, 0.86)
                c = spine(t)
                tx, ty = tangent(t)
                nx, ny = -ty, tx
                w = w0 * prof(t)
                off = rng.uniform(-0.55, 0.55) * w
                sx = c[0] + nx * off + rng.uniform(-4, 4)
                sy = c[1] + ny * off + rng.uniform(-4, 4)
                ang = math.atan2(ty, tx) + rng.uniform(-0.95, 0.95)
                ln = rng.uniform(9, 17)
                key = rng.choices(["mid", "light", "dark", "gold"], weights=[5, 3, 2, 1])[0]
                needles[key].append(nseg(sx, sy, sx + math.cos(ang) * ln, sy + math.sin(ang) * ln))

            # tip fan
            tx, ty = tangent(1.0)
            tipx, tipy = spine(1.0)
            base = math.atan2(ty, tx) * 0.62 + math.radians(90) * 0.38
            for _j in range(5):
                ang = base + rng.uniform(-0.64, 0.64)
                ln = rng.uniform(16, 30) * needle_amt
                sx = tipx + rng.uniform(-4, 4)
                sy = tipy + rng.uniform(-3, 4)
                key = rng.choices(["light", "mid", "gold", "frost"], weights=[4, 4, 2, 2 if tier_index < 2 else 1])[0]
                needles[key].append(nseg(sx, sy, sx + math.cos(ang) * ln, sy + math.sin(ang) * ln))

        # ---- contour fuzz: needle clusters on the outer silhouette
        for side in (-1, 1):
            for idx, (hw, ty) in enumerate(tips):
                xx = CX + side * (hw + rng.uniform(0, 5))
                yy = ty + rng.uniform(-8, 8)
                ang = math.atan2(yy - root_y, xx - CX) * 0.66 + math.radians(90) * 0.34
                for _j in range(4):
                    a2 = ang + rng.uniform(-0.64, 0.64)
                    ln = rng.uniform(15, 29) * needle_amt
                    ex = xx + math.cos(a2) * ln
                    ey = yy + math.sin(a2) * ln * 0.94
                    key = rng.choices(["light", "mid", "gold", "frost", "dark"], weights=[4, 5, 2, 2 if tier_index < 2 else 1, 1])[0]
                    needles[key].append(nseg(xx, yy, ex, ey))

        # ---- emit form strokes, grouped
        out.append(f'<path d="{"".join(under)}" stroke="#04140f" stroke-width="5.5" stroke-linecap="round" opacity=".34" fill="none"/>')
        out.append(f'<path d="{"".join(band_lo)}" stroke="#b7cf9d" stroke-width="5" stroke-linecap="round" opacity=".17" fill="none"/>')
        out.append(f'<path d="{"".join(band_hi)}" stroke="#e2e6bd" stroke-width="1.8" stroke-linecap="round" opacity=".46" fill="none"/>')

        # ---- emit needles grouped by colour
        nsty = {
            "dark": ("#06201a", 2.0, 0.75),
            "mid": ("#3c7b5e", 1.8, 0.8),
            "light": ("#8db78a", 1.6, 0.68),
            "gold": ("#e7c785", 1.45, 0.62),
            "frost": ("#e4ead4", 1.55, 0.55),
        }
        for key, dlist in needles.items():
            if dlist:
                col, sw, op = nsty[key]
                out.append(f'<path d="{"".join(dlist)}" stroke="{col}" stroke-width="{n(sw)}" stroke-linecap="round" opacity="{n(op)}" fill="none"/>')

        # ---- snow dust on the upper tiers
        if tier_index < 2:
            dots = []
            for _ in range(10):
                hw, ty = rng.choice([t for t in tips if t[1] < 430] or tips)
                side = rng.choice([-1, 1])
                xx = CX + side * hw * rng.uniform(0.2, 0.9)
                yy = ty + rng.uniform(-26, 6)
                r = rng.uniform(1.0, 2.2)
                dots.append(f'<circle cx="{round(xx)}" cy="{round(yy)}" r="{n(r)}" fill="#f6f1e0" opacity="{n(rng.uniform(0.35, 0.68))}"/>')
            out.append("".join(dots))

    for i, tier in enumerate(reversed(TIERS)):
        out.append(f'<g id="tier-{tier["name"]}">')
        draw_tier(tier, len(TIERS) - 1 - i)
        out.append("</g>")

    # ============================================================== apex fill
    out.append('<g id="apex-fill">')
    apex_needles = {"mid": [], "light": [], "gold": []}
    for tx, ty, w0, var in ((386, 262, 18, "b1"), (414, 262, 18, "b2"), (400, 274, 16, "b1")):
        d, sp, tg, _, _ = bough_fill((400, 166), (tx, ty), w0, rng, 3, 6, 0.9, 8, steps=6)
        out.append(f'<path d="{d}" fill="url(#{var})"/>')
        out.append(f'<path d="{polyline(bough_edge_pts(sp, tg, w0, 0.44, t0=0.1, t1=0.9, steps=4))}" stroke="#e2e6bd" stroke-width="1.7" stroke-linecap="round" opacity=".45" fill="none"/>')
        for t in (0.3, 0.58, 0.84):
            c = sp(t)
            ttx, tty = tg(t)
            for sgn in (-1, 1):
                ang = math.atan2(tty, ttx) + sgn * 0.85 + rng.uniform(-0.2, 0.2)
                ln = rng.uniform(12, 22)
                key = rng.choices(["mid", "light", "gold"], weights=[4, 4, 1])[0]
                apex_needles[key].append(nseg(c[0], c[1], c[0] + math.cos(ang) * ln, c[1] + math.sin(ang) * ln))
    for key, col, sw, op in (("mid", "#3c7b5e", 1.8, 0.85), ("light", "#94bb8d", 1.6, 0.72), ("gold", "#e7c785", 1.4, 0.6)):
        if apex_needles[key]:
            out.append(f'<path d="{"".join(apex_needles[key])}" stroke="{col}" stroke-width="{n(sw)}" stroke-linecap="round" opacity="{n(op)}" fill="none"/>')
    out.append('</g>')

    # ============================================================== top tuft
    out.append('<g id="top-tuft">')
    tuft = {"mid": [], "light": [], "gold": []}
    for _ in range(12):
        ang = math.radians(-90 + rng.uniform(-58, 58))
        ln = rng.uniform(12, 22)
        sx = 400 + rng.uniform(-7, 7)
        sy = 162 + rng.uniform(-2, 5)
        ex = sx + math.cos(ang) * ln
        ey = sy + math.sin(ang) * ln
        tuft[rng.choices(["mid", "light", "gold"], weights=[4, 4, 2])[0]].append(f"M{Q(sx)} {Q(sy)}L{Q(ex)} {Q(ey)}")
    for key, col, sw, op in (("mid", "#3c7b5e", 1.9, 0.85), ("light", "#94bb8d", 1.7, 0.75), ("gold", "#e7c785", 1.5, 0.65)):
        if tuft[key]:
            out.append(f'<path d="{"".join(tuft[key])}" stroke="{col}" stroke-width="{n(sw)}" stroke-linecap="round" opacity="{n(op)}" fill="none"/>')
    out.append('</g>')

    # ============================================================== pinecones
    def pinecone(cx: float, cy: float, s: float = 1.0, rot: float = 0.0) -> str:
        parts = [f'<g transform="translate({n(cx)} {n(cy)}) rotate({n(rot)}) scale({n(s)})">']
        parts.append('<path d="M0 -19C1 -15 1 -12 0 -9" stroke="#7a5630" stroke-width="2.4" stroke-linecap="round" fill="none"/>')
        parts.append('<ellipse cx="0" cy="1" rx="10.5" ry="15" fill="#241810"/>')
        parts.append('<ellipse cx="-2" cy="-1" rx="9" ry="13" fill="#3b2918"/>')
        for r in range(5):
            y = -10 + r * 5.2
            cols = [-6.6, -2.2, 2.2, 6.6] if r in (1, 2, 3) else [-4.4, 0, 4.4]
            for cxx in cols:
                parts.append(f'<path d="M{n(cxx - 3.1)} {n(y)}q3.1 5.4 6.2 0" fill="#4a3320" stroke="#d6ad70" stroke-width="1.05" stroke-linecap="round" opacity=".85"/>')
        parts.append('<path d="M-6.6 1C-8 5 -7.4 9 -4.8 12" stroke="#edcb92" stroke-width="1.5" stroke-linecap="round" opacity=".5" fill="none"/>')
        parts.append('<path d="M-3 -13C-5 -10 -5.6 -7 -5.4 -5" stroke="#f0d7a6" stroke-width="1.2" stroke-linecap="round" opacity=".5" fill="none"/>')
        parts.append('<path d="M-4 -9C-5.6 -6 -6 -3 -5.6 0" stroke="#f6f1e0" stroke-width="1.8" stroke-linecap="round" opacity=".55" fill="none"/>')
        parts.append("</g>")
        return "".join(parts)

    out.append('<g id="pinecones">')
    out.append(pinecone(158, 512, 1.05, -13))
    out.append(pinecone(646, 540, 1.0, 12))
    out.append(pinecone(120, 682, 1.08, -8))
    out.append(pinecone(678, 744, 1.02, 10))
    out.append('</g>')

    # ============================================================ base sprigs
    out.append('<g id="base-sprigs">')
    sprig_rng = random.Random(SEED + 7)
    sprig_needles = {"mid": [], "light": [], "gold": []}
    for root, tip, w0 in (
        ((338, 934), (232, 956), 17),
        ((462, 936), (568, 954), 17),
        ((318, 952), (236, 976), 14),
        ((482, 954), (566, 974), 14),
    ):
        d, spine, tangent, upper, lower = bough_fill(root, tip, w0, sprig_rng, 3.5, 7, 0.6, 7, steps=6)
        out.append(f'<path d="{d}" fill="#1e4f3c"/>')
        out.append(f'<path d="{polyline(bough_edge_pts(spine, tangent, w0, 0.5, t0=0.1, t1=0.9, steps=5))}" stroke="#9fbd92" stroke-width="1.5" stroke-linecap="round" opacity=".5" fill="none"/>')
        for t in (0.35, 0.6, 0.85):
            c = spine(t)
            tx, ty = tangent(t)
            base = math.atan2(ty, tx)
            for _j in range(5):
                ang = base + sprig_rng.uniform(-0.7, 0.7)
                ln = sprig_rng.uniform(10, 20)
                ex = c[0] + math.cos(ang) * ln
                ey = c[1] + math.sin(ang) * ln
                key = sprig_rng.choices(["mid", "light", "gold"], weights=[4, 4, 1])[0]
                sprig_needles[key].append(f"M{Q(c[0])} {Q(c[1])}L{Q(ex)} {Q(ey)}")
    for key, col, sw, op in (("mid", "#3c7b5e", 1.8, 0.85), ("light", "#94bb8d", 1.6, 0.72), ("gold", "#e7c785", 1.4, 0.62)):
        if sprig_needles[key]:
            out.append(f'<path d="{"".join(sprig_needles[key])}" stroke="{col}" stroke-width="{n(sw)}" stroke-linecap="round" opacity="{n(op)}" fill="none"/>')
    # berries and gold beads
    for x, y, r in ((266, 946, 4.4), (286, 962, 3.4), (536, 944, 4.2), (520, 960, 3.2), (232, 964, 3.4), (570, 962, 3.2)):
        out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#crimson)"/><circle cx="{n(x - r * 0.32)}" cy="{n(y - r * 0.36)}" r="{n(r * 0.32)}" fill="#fffdf4" opacity=".85"/>')
    for x, y, r in ((250, 938, 2.2), (550, 936, 2.2), (240, 978, 1.8), (560, 976, 1.8), (300, 982, 1.6), (500, 982, 1.6), (372, 986, 1.5), (428, 986, 1.5)):
        out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#f6d89b" opacity=".85"/>')
    out.append('</g>')

    # ================================================================== pot
    out.append('<g id="pot">')
    # dark mouth + back rim
    out.append('<ellipse cx="400" cy="898" rx="114" ry="14" fill="#07130f"/>')
    out.append('<path d="M286 898A114 14 0 0 1 514 898" fill="none" stroke="url(#brass)" stroke-width="3"/>')
    # trunk emerging in front of the back rim and behind the front lip
    out.append('<path d="M373 878L427 878L432 912L368 912Z" fill="url(#trunk)"/>')
    out.append('<path d="M376 882C374 892 372 900 371 908" stroke="#d9a85c" stroke-width="2.4" opacity=".5" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M385 884C383 894 382 902 381 908M400 886C399 896 399 902 399 908M415 884C416 894 417 902 418 908" stroke="#1a0f09" stroke-width="1.8" opacity=".75" fill="none"/>')
    out.append('<path d="M392 890C391 898 390 902 390 908M408 892C409 898 409 902 410 908" stroke="#8a6338" stroke-width="1.3" opacity=".55" fill="none"/>')
    # a few loose needles drape over the trunk top so it grows out of the foliage
    tr_needles = []
    tr_rng = random.Random(SEED + 91)
    for _ in range(16):
        sx = 400 + tr_rng.uniform(-26, 26)
        sy = 880 + tr_rng.uniform(-5, 3)
        ang = math.radians(90 + tr_rng.uniform(-58, 58))
        ln = tr_rng.uniform(13, 27)
        tr_needles.append(nseg(sx, sy, sx + math.cos(ang) * ln, sy + math.sin(ang) * ln))
    out.append(f'<path d="{"".join(tr_needles)}" stroke="#2f6b52" stroke-width="2.2" stroke-linecap="round" opacity=".95" fill="none"/>')
    out.append('<path d="M384 879L392 886M400 878L400 888M416 879L408 886" stroke="#0b2a21" stroke-width="2.4" stroke-linecap="round" opacity=".9" fill="none"/>')
    # body
    out.append('<path d="M286 898Q400 914 514 898L488 962Q400 982 312 962Z" fill="url(#pot)"/>')
    out.append('<clipPath id="potclip"><path d="M286 898Q400 914 514 898L488 962Q400 982 312 962Z"/></clipPath>')
    out.append('<g clip-path="url(#potclip)">')
    for x0, x1 in ((306, 332), (342, 358), (380, 390), (420, 428), (462, 472)):
        out.append(f'<path d="M{x0} 902L{x1} 970" stroke="#0d0805" stroke-width="2.2" opacity=".55"/>')
        out.append(f'<path d="M{x0 + 2.6} 902L{x1 + 2.6} 970" stroke="#96693a" stroke-width="1.2" opacity=".34"/>')
    out.append('<path d="M293 906C288 924 296 946 318 962" stroke="#f0c47c" stroke-width="3.4" opacity=".32" stroke-linecap="round" fill="none"/>')
    out.append('<path d="M302 906C299 922 305 940 320 956" stroke="#ffe9b8" stroke-width="1.3" opacity=".32" stroke-linecap="round" fill="none"/>')
    out.append('<ellipse cx="422" cy="970" rx="94" ry="16" fill="#060302" opacity=".68"/>')
    out.append('</g>')
    # front rim
    out.append('<path d="M286 898A114 14 0 0 0 514 898" fill="none" stroke="url(#brass)" stroke-width="4.6" stroke-linecap="round"/>')
    out.append('<path d="M292 900A108 12 0 0 0 508 900" fill="none" stroke="#fff6dd" stroke-width="1.2" opacity=".55" stroke-linecap="round"/>')
    out.append('<path d="M292 903A108 12 0 0 0 508 903" fill="none" stroke="#5e3f19" stroke-width="1.4" opacity=".55" stroke-linecap="round"/>')
    # brass hoops
    out.append('<path d="M283 916Q400 932 517 916L515 930Q400 946 285 930Z" fill="url(#brass)"/>')
    out.append('<path d="M287 919.4Q400 935 513 919.4" stroke="#fff6dd" stroke-width="1.5" opacity=".62" fill="none"/>')
    out.append('<path d="M287 928.4Q400 944 513 928.4" stroke="#5e3f19" stroke-width="1.3" opacity=".65" fill="none"/>')
    out.append('<path d="M312 952Q400 968 488 952L486 962Q400 978 314 962Z" fill="url(#brass)"/>')
    out.append('<path d="M316 955.4Q400 971 484 955.4" stroke="#fff6dd" stroke-width="1.3" opacity=".55" fill="none"/>')
    out.append('<path d="M316 960.4Q400 976 484 960.4" stroke="#5e3f19" stroke-width="1.2" opacity=".6" fill="none"/>')
    for x, y in ((302, 924), (346, 930.4), (400, 933), (454, 930.4), (498, 924), (326, 958), (400, 964.4), (474, 958)):
        out.append(f'<circle cx="{x}" cy="{y}" r="2.5" fill="#7d5420"/><circle cx="{n(x - 0.6)}" cy="{n(y - 0.7)}" r="1.2" fill="#fff1cd" opacity=".82"/>')
    # snow on rim, left and right
    out.append('<path d="M296 899C306 896 322 896 336 899" stroke="#f4efdf" stroke-width="2.4" opacity=".42" stroke-linecap="round" fill="none"/>')
    out.append('<path d="M466 896C478 894 492 895 504 898" stroke="#f4efdf" stroke-width="2.2" opacity=".36" stroke-linecap="round" fill="none"/>')
    for sx, sy, sr in ((256, 978, 2.0), (272, 981, 1.6), (300, 983, 1.4), (520, 979, 2.0), (536, 982, 1.6), (505, 983, 1.4), (410, 990, 1.5), (390, 992, 1.3)):
        out.append(f'<circle cx="{sx}" cy="{sy}" r="{sr}" fill="#f8f3e2" opacity=".5"/>')
    out.append('</g>')

    # ============================================================ crimson bow
    out.append('<g id="bow">')
    out.append('<ellipse cx="400" cy="946" rx="62" ry="16" fill="#050d0a" opacity=".62" filter="url(#soft3)"/>')
    # tails, notched ends
    out.append('<path d="M391 934C376 946 354 958 332 976L344 985L350 980L358 988C374 972 392 958 403 944Z" fill="url(#crimson)"/>')
    out.append('<path d="M409 934C424 946 446 958 468 976L456 985L450 980L442 988C426 972 408 958 397 944Z" fill="url(#crimson)"/>')
    out.append('<path d="M338 972C358 958 380 946 398 934" stroke="#fbd0c5" stroke-width="1.8" opacity=".62" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M462 972C442 958 420 946 402 934" stroke="#fbd0c5" stroke-width="1.5" opacity=".48" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M334 976L344 985M466 976L456 985" stroke="url(#brass)" stroke-width="1.8" opacity=".9" stroke-linecap="round"/>')
    # loops
    out.append('<path d="M396 930C374 906 326 898 314 916C303 934 342 950 397 940Z" fill="url(#crimson)"/>')
    out.append('<path d="M404 930C426 906 474 898 486 916C497 934 458 950 403 940Z" fill="url(#crimson)"/>')
    out.append('<path d="M322 914C334 904 362 907 386 921" stroke="#fde0d7" stroke-width="2.4" opacity=".72" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M478 914C466 904 438 907 414 921" stroke="#fde0d7" stroke-width="2" opacity=".56" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M318 926C338 938 368 943 388 940" stroke="#7e2a25" stroke-width="2.6" opacity=".58" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M482 926C462 938 432 943 412 940" stroke="#7e2a25" stroke-width="2.6" opacity=".58" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M330 917C340 911 356 911 370 916" stroke="#fff4ee" stroke-width="1.2" opacity=".4" fill="none" stroke-linecap="round"/>')
    # knot
    out.append('<rect x="386" y="920" width="28" height="21" rx="9" fill="url(#crimsonDark)"/>')
    out.append('<path d="M391 924C395 921 404 920 410 922" stroke="#fbd0c5" stroke-width="2" opacity=".72" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M388 939C396 942 404 942 412 939" stroke="#5c1d19" stroke-width="1.6" opacity=".6" fill="none" stroke-linecap="round"/>')
    # gold star charm
    out.append('<path d="M451 940C454 947 456 952 457 958" stroke="url(#brass)" stroke-width="1.8" fill="none" stroke-linecap="round"/>')
    out.append('<g transform="translate(458 966) rotate(8)">')
    out.append('<circle cx="0" cy="0" r="13" fill="#f6d89b" opacity=".2"/>')
    out.append('<path d="M0 -8.6L2.5 -2.7L8.8 -2.1L4 2.1L5.4 8.2L0 5L-5.4 8.2L-4 2.1L-8.8 -2.1L-2.5 -2.7Z" fill="url(#starBase)" stroke="#b07f36" stroke-width=".7" stroke-linejoin="round"/>')
    out.append('<circle cx="-1.7" cy="-2.5" r="1.3" fill="#fffdf4" opacity=".88"/>')
    out.append('</g>')
    out.append('</g>')

    # ============================================================= gold ribbon
    out.append('<g id="gold-ribbon">')
    rib = []
    steps_r = 78
    for i in range(steps_r + 1):
        t = i / steps_r
        y = 186 + 676 * t
        amp = env(y) * 0.82
        x = CX + amp * math.sin(2 * math.pi * 3.05 * t + 0.16)
        rib.append((x, y, t))
    center_pts, left_pts, right_pts, hi_pts = [], [], [], []
    for i, (x, y, t) in enumerate(rib):
        if i == 0:
            dx, dy = rib[1][0] - x, rib[1][1] - y
        elif i == len(rib) - 1:
            dx, dy = x - rib[i - 1][0], y - rib[i - 1][1]
        else:
            dx, dy = rib[i + 1][0] - rib[i - 1][0], rib[i + 1][1] - rib[i - 1][1]
        nx, ny = norm((-dy, dx))
        taper = max(0.1, min(1.0, t / 0.07, (1.0 - t) / 0.08))
        w = (2.0 + 1.25 * (0.5 + 0.5 * math.sin(2 * math.pi * 3.4 * t + 0.7))) * taper
        center_pts.append((x, y))
        left_pts.append((x + nx * w, y + ny * w))
        right_pts.append((x - nx * w, y - ny * w))
        hi_pts.append((x - nx * w * 0.45, y - ny * w * 0.45))
    band = "M" + "L".join(P(*p) for p in left_pts) + "L" + "L".join(P(*p) for p in reversed(right_pts)) + "Z"
    out.append(f'<path d="{polyline(center_pts)}" stroke="#03110d" stroke-width="7" opacity=".28" fill="none" stroke-linecap="round"/>')
    out.append(f'<path d="{band}" fill="url(#ribbonGold)"/>')
    out.append(f'<path d="{polyline(hi_pts)}" stroke="#fff8e4" stroke-width="1.05" opacity=".8" fill="none" stroke-linecap="round"/>')
    out.append(f'<path d="{polyline(left_pts)}" stroke="#7a5220" stroke-width=".7" opacity=".55" fill="none"/>')
    beads = []
    for i in range(9, steps_r - 4, 11):
        x, y, _ = rib[i]
        beads.append(f'<circle cx="{round(x)}" cy="{round(y)}" r="2.1" fill="#fff3d2"/>')
    out.append("".join(beads))
    out.append('</g>')

    # ================================================================= lights
    out.append('<g id="lights">')
    slots = []
    ROWS = [
        (28, [44, 56]), (35, [38, 50, 62]), (42, [32, 43, 57, 68]),
        (49, [28, 38, 50, 62, 72]), (56, [25, 35, 45, 55, 65, 75]),
        (63, [25, 35, 45, 55, 65, 75]), (70, [22, 31, 40, 50, 60, 69, 78]),
        (77, [20, 30, 40, 50, 60, 70, 80]), (84, [18, 27, 36, 45, 55, 64, 73, 82]),
    ]
    for ry, xs in ROWS:
        for rx in xs:
            slots.append((rx * 8, ry * 10))
    lrng = random.Random(SEED + 21)
    bulbs = []
    anchors = [
        (400, 262), (330, 300), (470, 300), (292, 362), (508, 362), (250, 410),
        (550, 412), (305, 455), (505, 458), (220, 520), (585, 522), (270, 580),
        (530, 582), (190, 610), (610, 612), (245, 665), (555, 668), (160, 725),
        (640, 728), (210, 795), (590, 795), (140, 815), (360, 815), (450, 752),
        (335, 690), (465, 688), (375, 598), (430, 536), (330, 520), (470, 552),
    ]
    for (x, y) in anchors:
        if all((x - sx) ** 2 + (y - sy) ** 2 > 38 ** 2 for sx, sy in slots) and all((x - bx) ** 2 + (y - by) ** 2 > 34 ** 2 for bx, by in bulbs):
            bulbs.append((x, y))
    for _ in range(340):
        y = lrng.uniform(245, 860)
        e = env(y)
        x = CX + lrng.uniform(-0.86, 0.86) * e
        if any((x - sx) ** 2 + (y - sy) ** 2 < 40 ** 2 for sx, sy in slots):
            continue
        if any((x - bx) ** 2 + (y - by) ** 2 < 40 ** 2 for bx, by in bulbs):
            continue
        bulbs.append((x, y))
        if len(bulbs) >= 41:
            break
    glow_els, core_els = [], []
    for i, (x, y) in enumerate(sorted(bulbs, key=lambda p: p[1])):
        hero = i % 9 == 0
        r = 5.6 if hero else lrng.uniform(3.2, 4.4)
        halo = 37 if hero else lrng.uniform(22, 30)
        glow_els.append(f'<circle cx="{round(x)}" cy="{round(y)}" r="{round(halo)}" fill="url(#bulbGlow)" opacity="{n(0.9 if hero else lrng.uniform(0.6, 0.85))}"/>')
        core_els.append(f'<circle cx="{round(x)}" cy="{round(y)}" r="{n(r)}" fill="url(#bulb)"/>')
        core_els.append(f'<circle cx="{round(x - r * 0.3)}" cy="{round(y - r * 0.35)}" r="{n(r * 0.34)}" fill="#fffdf6" opacity=".95"/>')
        if hero:
            rr = r + 8
            core_els.append(f'<path d="M{n(x)} {n(y - rr)}Q{n(x + 1.4)} {n(y - 1.4)} {n(x + rr)} {n(y)}Q{n(x + 1.4)} {n(y + 1.4)} {n(x)} {n(y + rr)}Q{n(x - 1.4)} {n(y + 1.4)} {n(x - rr)} {n(y)}Q{n(x - 1.4)} {n(y - 1.4)} {n(x)} {n(y - rr)}Z" fill="#fff6da" opacity=".75"/>')
    out.append("".join(glow_els))
    out.append("".join(core_els))
    out.append('</g>')

    # ============================================================== snow / dust
    out.append('<g id="snow">')
    srng = random.Random(SEED + 33)
    snow = []
    for _ in range(28):
        y = srng.uniform(190, 880)
        e = env(y) * srng.uniform(0.25, 0.98)
        x = CX + srng.uniform(-1, 1) * e
        r = srng.uniform(0.8, 2.1)
        snow.append(f'<circle cx="{round(x)}" cy="{round(y)}" r="{n(r)}" fill="#f8f3e2" opacity="{n(srng.uniform(0.25, 0.6))}"/>')
    out.append("".join(snow))
    for x, y, r, op in ((262, 148, 3.2, 0.55), (545, 196, 2.8, 0.45), (180, 365, 3.0, 0.42), (630, 395, 3.0, 0.45),
                         (138, 610, 2.8, 0.4), (668, 580, 2.8, 0.4), (212, 746, 2.6, 0.38), (592, 828, 2.8, 0.4),
                         (318, 122, 2.6, 0.6), (486, 132, 2.4, 0.55), (700, 470, 2.0, 0.34), (96, 520, 2.0, 0.32)):
        out.append(sparkle(x, y, r, "#fff4d4", op))
    for x, y, r, op in ((322, 44, 2.0, 0.7), (476, 38, 2.2, 0.65), (500, 92, 1.8, 0.55), (300, 100, 1.9, 0.6),
                         (360, 12, 1.6, 0.55), (444, 8, 1.8, 0.5), (520, 62, 1.6, 0.45), (280, 72, 1.7, 0.5),
                         (474, 124, 1.4, 0.45), (330, 128, 1.5, 0.45)):
        out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#ffe9b8" opacity="{op}"/>')
    out.append('</g>')

    # ================================================================== star
    out.append('<g id="star">')
    out.append('<g stroke="#ffe6ae" stroke-linecap="round" opacity=".42">')
    for ang in (-90, -62, -118, -28, -152, 0, 180, 30, 150):
        a = math.radians(ang)
        r0 = 64
        r1 = 96 if ang == -90 else (86 if ang in (0, 180) else 80)
        out.append(f'<path d="M{round(400 + math.cos(a) * r0)} {round(80 + math.sin(a) * r0)}L{round(400 + math.cos(a) * r1)} {round(80 + math.sin(a) * r1)}" stroke-width="{n(2.6 if ang == -90 else 1.8)}"/>')
    out.append('</g>')

    star_cx, star_cy = 400.0, 80.0
    R, r = 61.0, 24.5
    outer = []
    for k in range(5):
        a = math.radians(-90 + k * 72)
        outer.append((star_cx + R * math.cos(a), star_cy + R * math.sin(a)))
        a2 = math.radians(-90 + k * 72 + 36)
        outer.append((star_cx + r * math.cos(a2), star_cy + r * math.sin(a2)))
    star_d = "M" + "L".join(P(*p) for p in outer) + "Z"
    out.append(f'<path d="{star_d}" fill="url(#starBase)"/>')
    facets = []
    for k in range(5):
        tip = outer[k * 2]
        cw = outer[(k * 2 + 1) % 10]
        ccw = outer[(k * 2 - 1) % 10]
        for inner in (ccw, cw):
            lit = (inner[0] + tip[0]) / 2 < star_cx
            if lit:
                facets.append(f'<path d="M{n(star_cx)} {n(star_cy)}L{P(*tip)}L{P(*inner)}Z" fill="#fff9e6" opacity=".5"/>')
            else:
                facets.append(f'<path d="M{n(star_cx)} {n(star_cy)}L{P(*tip)}L{P(*inner)}Z" fill="#8a5f27" opacity=".36"/>')
    out.append("".join(facets))
    out.append(f'<path d="{star_d}" fill="none" stroke="#fff3cf" stroke-width="1.8" stroke-linejoin="round" opacity=".9"/>')
    inner_pts = []
    Ri, ri = R * 0.54, r * 0.54
    for k in range(5):
        a = math.radians(-90 + k * 72)
        inner_pts.append((star_cx + Ri * math.cos(a), star_cy + Ri * math.sin(a)))
        a2 = math.radians(-90 + k * 72 + 36)
        inner_pts.append((star_cx + ri * math.cos(a2), star_cy + ri * math.sin(a2)))
    inner_d = "M" + "L".join(P(*p) for p in inner_pts) + "Z"
    out.append(f'<path d="{inner_d}" fill="url(#starCore)" opacity=".96"/>')
    out.append(f'<path d="{inner_d}" fill="none" stroke="#fff3cf" stroke-width="1.1" stroke-linejoin="round" opacity=".8"/>')
    out.append(sparkle(star_cx, star_cy, 13, "#fffdf4", 0.95))
    out.append('<circle cx="400" cy="80" r="4.4" fill="#fffdf4" opacity=".95"/>')
    out.append(sparkle(381, 57, 6.0, "#fffdf4", 0.92, 12))
    out.append(sparkle(423, 61, 4.2, "#fffdf4", 0.85, -8))
    out.append(sparkle(402, 104, 4.6, "#fffdf4", 0.8))
    out.append(sparkle(359, 69, 3.4, "#fffdf4", 0.75, 20))
    out.append(sparkle(445, 88, 3.8, "#fffdf4", 0.78, 14))
    out.append('</g>')

    # ============================================================ topper bow
    out.append('<g id="topper-bow">')
    out.append('<path d="M396 140C386 131 370 128 365 136C360 144 376 150 396 146Z" fill="url(#goldFoil)"/>')
    out.append('<path d="M404 140C414 131 430 128 435 136C440 144 424 150 404 146Z" fill="url(#goldFoil)"/>')
    out.append('<path d="M396 146C390 154 384 160 378 164L384 168C390 162 396 156 401 149Z" fill="url(#goldFoil)"/>')
    out.append('<path d="M404 146C410 154 416 160 422 164L416 168C410 162 404 156 399 149Z" fill="url(#goldFoil)"/>')
    out.append('<ellipse cx="400" cy="143" rx="6.2" ry="6.6" fill="url(#brass)"/>')
    out.append('<circle cx="400" cy="143" r="2.4" fill="#c64a3f"/>')
    out.append('<circle cx="399.2" cy="142.2" r=".9" fill="#fffdf4" opacity=".9"/>')
    out.append('<path d="M367 134C374 131 384 133 392 138" stroke="#fff8e6" stroke-width="1.4" opacity=".75" fill="none" stroke-linecap="round"/>')
    out.append('<path d="M433 134C426 131 416 133 408 138" stroke="#fff8e6" stroke-width="1.2" opacity=".6" fill="none" stroke-linecap="round"/>')
    out.append('</g>')

    # ================================================================ finish
    out.append("</svg>")
    svg = "".join(out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(svg, encoding="utf-8")
    size = out_path.stat().st_size
    print(f"wrote {out_path} — {size / 1024:.1f} KB")
    if size > 120 * 1024:
        print(f"WARNING: tree.svg is {size / 1024:.1f} KB (>120KB target)")


if __name__ == "__main__":
    main()
