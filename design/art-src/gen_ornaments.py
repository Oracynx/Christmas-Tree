#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Original ornament artwork for Christmas Tree.
Generates 6 shapes x 6 colours = 36 hand-glazed / gold-foil SVGs (96x96 viewBox)
into apps/web/public/assets/ornaments/{shape}-{color}.svg.

Design language
---------------
* Enamel glaze: diagonal light->base->dark gradient, soft upper-left specular,
  deep lower shadow, thin reflected rim light.
* Gold foil: a shared five-stop brass gradient for the hanging loop, cap and
  filigree medallions; same star-dust motif on every shape.
* No hard cartoon outlines, no filters, no external references. Gradients only,
  so 48 ornaments stay cheap to paint on mobile.
* Every shape shares the same hanging loop (cy=9.6) and the same 'top light'
  direction; bodies sit inside x 8-88, y 20-88 in the 96x96 viewBox.

Run:  python design/art-src/gen_ornaments.py
"""
from __future__ import annotations

import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps" / "web" / "public" / "assets" / "ornaments"
OUT.mkdir(parents=True, exist_ok=True)

PALETTES = {
    "gold":    {"base": "#E7B45A", "light": "#FBE5B0", "dark": "#A9782E"},
    "crimson": {"base": "#C84A3E", "light": "#F08E7C", "dark": "#7E2A25"},
    "ivory":   {"base": "#F3E8D2", "light": "#FFF9EE", "dark": "#C9B58E"},
    "blush":   {"base": "#DFA092", "light": "#F6D3C8", "dark": "#A5665B"},
    "sky":     {"base": "#82B4C8", "light": "#C7E3EC", "dark": "#4B7D92"},
    "emerald": {"base": "#2F7D5B", "light": "#79B99A", "dark": "#174A35"},
}
SHAPES = ["ball", "bell", "gift", "candy", "star", "snowflake"]
COLORS = ["gold", "crimson", "ivory", "blush", "sky", "emerald"]


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------
def n(v: float) -> str:
    s = f"{v:.1f}"
    return s[:-2] if s.endswith(".0") else s


def sparkle(cx: float, cy: float, r: float, fill: str = "url(#gd)", opacity: float = 1.0, extra: str = "") -> str:
    q = r * 0.13
    return (
        f'<path d="M{n(cx)} {n(cy - r)}Q{n(cx + q)} {n(cy - q)} {n(cx + r)} {n(cy)}'
        f'Q{n(cx + q)} {n(cy + q)} {n(cx)} {n(cy + r)}'
        f'Q{n(cx - q)} {n(cy + q)} {n(cx - r)} {n(cy)}'
        f'Q{n(cx - q)} {n(cy - q)} {n(cx)} {n(cy - r)}Z" fill="{fill}" opacity="{n(opacity)}"{extra}/>'
    )


def dot(cx: float, cy: float, r: float, fill: str = "url(#gd)", opacity: float = 1.0) -> str:
    return f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="{fill}" opacity="{n(opacity)}"/>'


def polish(cx: float, cy: float, r: float, fill: str = "#fff9ea", opacity: float = 0.9) -> str:
    """Tiny glazed specular pearl."""
    return f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="{fill}" opacity="{n(opacity)}"/>'


def loop() -> str:
    """Shared gold hanging loop (all ornaments)."""
    return (
        '<circle cx="48" cy="9.6" r="4.1" fill="none" stroke="url(#mg)" stroke-width="2.5"/>'
        '<path d="M45.3 7.3a4.1 4.1 0 0 1 4.3-.8" fill="none" stroke="#fff8e6" stroke-width="1.05" stroke-linecap="round" opacity=".9"/>'
    )


def common_defs(pal: dict) -> str:
    is_gold = pal["base"].upper() == "#E7B45A"
    if is_gold:
        gd = ('<linearGradient id="gd" x1="0" y1="0" x2="1" y2="1">'
              '<stop offset="0" stop-color="#fff1cc"/><stop offset=".3" stop-color="#e0ad5c"/>'
              '<stop offset=".62" stop-color="#b07f36"/><stop offset="1" stop-color="#7d5420"/></linearGradient>')
        mg = ('<linearGradient id="mg" x1="0" y1="0" x2=".9" y2="1">'
              '<stop offset="0" stop-color="#fbe8bf"/><stop offset=".3" stop-color="#d7a24c"/>'
              '<stop offset=".68" stop-color="#a9782e"/><stop offset="1" stop-color="#6c471b"/></linearGradient>')
    else:
        gd = ('<linearGradient id="gd" x1="0" y1="0" x2="1" y2="1">'
              '<stop offset="0" stop-color="#fff7dd"/><stop offset=".28" stop-color="#f6d89b"/>'
              '<stop offset=".56" stop-color="#dfae5c"/><stop offset=".8" stop-color="#b9863a"/>'
              '<stop offset="1" stop-color="#8f6428"/></linearGradient>')
        mg = ('<linearGradient id="mg" x1="0" y1="0" x2=".9" y2="1">'
              '<stop offset="0" stop-color="#fff8e4"/><stop offset=".3" stop-color="#f4cf8a"/>'
              '<stop offset=".58" stop-color="#dfae5c"/><stop offset=".82" stop-color="#a9782e"/>'
              '<stop offset="1" stop-color="#6f4a1c"/></linearGradient>')
    return (
        '<defs>'
        f'<linearGradient id="mg" x1="0" y1="0" x2=".9" y2="1">{mg.split(">", 1)[1]}'
        '<linearGradient id="gd" x1="0" y1="0" x2="1" y2="1">' + gd.split(">", 1)[1] +
        f'<linearGradient id="bg" x1=".12" y1=".02" x2=".86" y2=".98">'
        f'<stop offset="0" stop-color="{pal["light"]}"/><stop offset=".36" stop-color="{pal["base"]}"/>'
        f'<stop offset=".76" stop-color="{pal["base"]}"/><stop offset="1" stop-color="{pal["dark"]}"/></linearGradient>'
        '<radialGradient id="hl" cx=".5" cy=".5" r=".5">'
        '<stop offset="0" stop-color="#fff" stop-opacity=".92"/>'
        '<stop offset=".5" stop-color="#fff" stop-opacity=".34"/>'
        '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
        '<linearGradient id="sh" x1=".2" y1="0" x2=".7" y2="1">'
        f'<stop offset="0" stop-color="{pal["dark"]}" stop-opacity="0"/>'
        f'<stop offset=".55" stop-color="{pal["dark"]}" stop-opacity=".42"/>'
        f'<stop offset="1" stop-color="{pal["dark"]}" stop-opacity=".88"/></linearGradient>'
        '<linearGradient id="rb" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#fff7dd"/><stop offset=".3" stop-color="#f6d89b"/>'
        '<stop offset=".58" stop-color="#dfae5c"/><stop offset=".82" stop-color="#b9863a"/>'
        '<stop offset="1" stop-color="#8f6428"/></linearGradient>'
        '</defs>'
    )


# ---------------------------------------------------------------------------
# 1. BALL — round glazed bauble with a foil star medallion
# ---------------------------------------------------------------------------
def ball(p: dict) -> tuple[str, str]:
    defs = '<clipPath id="c"><circle cx="48" cy="55" r="32.4"/></clipPath>'
    s = []
    s.append(loop())
    s.append('<g>')
    s.append('<circle cx="48" cy="55" r="32.4" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#c)">')
    s.append('<ellipse cx="55" cy="86" rx="33" ry="19" fill="url(#sh)"/>')
    s.append('<ellipse cx="33.5" cy="39" rx="14" ry="18" fill="url(#hl)" transform="rotate(-28 33.5 39)"/>')
    s.append('<path d="M68.6 79.6A31 31 0 0 0 79.6 58" fill="none" stroke="' + p["light"] + '" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>')
    s.append('</g>')
    # foil band + medallion
    s.append('<path d="M22.8 42.6Q48 34.8 73.2 42.6" fill="none" stroke="url(#gd)" stroke-width="2.1" stroke-linecap="round"/>')
    s.append('<path d="M24.4 40.2Q48 32.8 71.6 40.2" fill="none" stroke="#fff6df" stroke-width=".8" stroke-linecap="round" opacity=".5"/>')
    for x, y in ((31, 38.3), (48, 36.0), (65, 38.3)):
        s.append(dot(x, y, 1.5))
    s.append('<circle cx="48" cy="57.5" r="14.4" fill="none" stroke="url(#gd)" stroke-width="1.3" opacity=".8"/>')
    s.append('<circle cx="48" cy="57.5" r="11.6" fill="none" stroke="url(#gd)" stroke-width=".7" opacity=".55"/>')
    s.append(sparkle(48, 57.5, 10.6))
    s.append(dot(48, 57.5, 2.2, "#fff7dd", 0.95))
    for x, y in ((34, 73.5), (41, 77.2), (48, 78.4), (55, 77.2), (62, 73.5)):
        s.append(dot(x, y, 1.45))
    s.append(polish(34.2, 35.8, 5.2, "#fffdf4", 0.85))
    s.append(polish(38.6, 31.6, 2.1, "#fffdf4", 0.9))
    s.append('</g>')
    # cap on top of the ball
    s.append('<g>')
    s.append('<path d="M42.2 25.6C41.7 20.8 43.3 15.4 48 15.4s6.3 5.4 5.8 10.2l1.9 3.4c-3.9 2.3-11.5 2.3-15.4 0z" fill="url(#mg)"/>')
    s.append('<ellipse cx="48" cy="28.9" rx="8.4" ry="2.5" fill="#8a5f27" opacity=".85"/>')
    s.append('<path d="M43.2 22.7c.2-3.3 1.8-5.5 4-5.8" fill="none" stroke="#fff6df" stroke-width="1.3" stroke-linecap="round" opacity=".85"/>')
    s.append('</g>')
    return "".join(s), defs


# ---------------------------------------------------------------------------
# 2. BELL — flared glazed bell with foil lip band, star and clapper
# ---------------------------------------------------------------------------
def bell(p: dict) -> tuple[str, str]:
    body = ("M48 22.6C57.6 22.6 63 28 64 36.4C65.1 46 68.6 55.2 74.6 63.6"
            "C77.6 67.6 81.2 71.4 82.6 75.4C83.4 77.6 81.7 79.1 79 79.5"
            "C69 81.5 27 81.5 17 79.5C14.3 79.1 12.6 77.6 13.4 75.4"
            "C14.8 71.4 18.4 67.6 21.4 63.6C27.4 55.2 30.9 46 32 36.4"
            "C33 28 38.4 22.6 48 22.6Z")
    defs = f'<clipPath id="c"><path d="{body}"/></clipPath>'
    s = []
    s.append(loop())
    # crown + loop collar
    s.append('<path d="M42.4 19.2C42.4 15.8 44.9 13.8 48 13.8s5.6 2 5.6 5.4l1 5.2H41.4z" fill="url(#mg)"/>')
    s.append('<ellipse cx="48" cy="24.2" rx="8" ry="2.4" fill="#8a5f27" opacity=".9"/>')
    s.append('<path d="M44.4 17.4c.8-1.2 2.2-1.8 3.6-1.8" fill="none" stroke="#fff6df" stroke-width="1.2" stroke-linecap="round" opacity=".9"/>')
    # clapper (behind body lip)
    s.append('<path d="M48 79v3.6" stroke="#8a5f27" stroke-width="2.6"/>')
    s.append('<circle cx="48" cy="86.2" r="4.6" fill="url(#mg)"/>')
    s.append(polish(46.4, 84.6, 1.5, "#fff9ea", 0.9))
    # body
    s.append(f'<path d="{body}" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#c)">')
    s.append('<ellipse cx="52" cy="82" rx="37" ry="18" fill="url(#sh)"/>')
    s.append('<ellipse cx="36" cy="42" rx="8.6" ry="17" fill="url(#hl)" transform="rotate(-9 36 42)"/>')
    s.append('<path d="M35.8 28.6C31.6 39 30.4 50 24.4 62.6" fill="none" stroke="' + p["light"] + '" stroke-width="2.4" stroke-linecap="round" opacity=".6"/>')
    s.append('<path d="M67.4 76.6A36 36 0 0 0 78.6 63.4" fill="none" stroke="' + p["light"] + '" stroke-width="2" stroke-linecap="round" opacity=".42"/>')
    # foil lip band
    s.append('<path d="M12.4 73.8Q48 82.6 83.6 73.8L84 76.6Q48 85.8 12 76.6Z" fill="url(#gd)"/>')
    s.append('<path d="M14.4 74.8Q48 83.2 81.6 74.8" fill="none" stroke="#fff8e6" stroke-width=".8" opacity=".6"/>')
    s.append('</g>')
    # filigree: collar arc, star, dots
    s.append('<path d="M32.6 43.4Q48 49 63.4 43.4" fill="none" stroke="url(#gd)" stroke-width="2" stroke-linecap="round"/>')
    s.append('<path d="M33.2 41.2Q48 46.6 62.8 41.2" fill="none" stroke="#fff6df" stroke-width=".75" stroke-linecap="round" opacity=".5"/>')
    for x, y in ((35.2, 54.8), (40.2, 58.1), (48, 59.3), (55.8, 58.1), (60.8, 54.8)):
        s.append(dot(x, y, 1.35))
    s.append(sparkle(48, 52.2, 8.2))
    s.append(dot(48, 52.2, 1.9, "#fff7dd", 0.95))
    s.append(polish(35.6, 34.2, 3.4, "#fffdf4", 0.8))
    s.append(polish(40.4, 30.6, 1.8, "#fffdf4", 0.85))
    return "".join(s), defs


# ---------------------------------------------------------------------------
# 3. GIFT — little hand-wrapped parcel with foil ribbon, bow and star tag
# ---------------------------------------------------------------------------
def gift(p: dict) -> tuple[str, str]:
    is_gold = p["base"].upper() == "#E7B45A"
    ribbon = "url(#rb)" if not is_gold else "url(#iv)"
    ribbon_edge = "#8f6428" if not is_gold else "#b49a6c"
    defs = (
        '<linearGradient id="iv" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#fffdf6"/><stop offset=".42" stop-color="#f3e8d2"/>'
        '<stop offset=".78" stop-color="#e2d2b2"/><stop offset="1" stop-color="#c9b58e"/></linearGradient>'
        '<clipPath id="cbase"><rect x="21" y="49" width="54" height="35.4" rx="3.4"/></clipPath>'
        '<clipPath id="clid"><rect x="16.6" y="39.8" width="62.8" height="9.8" rx="3.2"/></clipPath>'
    )
    s = []
    s.append(loop())
    s.append('<path d="M48 13.4V21.6" stroke="url(#mg)" stroke-width="2.4" stroke-linecap="round"/>')
    # box base
    s.append('<rect x="21" y="49" width="54" height="35.4" rx="3.4" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#cbase)">')
    s.append('<ellipse cx="52" cy="86" rx="34" ry="13" fill="url(#sh)"/>')
    s.append('<path d="M22 50.4h52" stroke="#fff" stroke-width="1.6" opacity=".18"/>')
    s.append('<path d="M21.6 52.2v27" stroke="' + p["light"] + '" stroke-width="2.2" opacity=".42"/>')
    # wrap pattern: scattered foil stars + dots
    for x, y, r in ((28, 55, 3.6), (34.6, 68.6, 3.2), (67.2, 56.4, 3.6), (62.4, 73.4, 3.2), (29.4, 77.6, 2.8), (69.8, 70.6, 2.6)):
        s.append(sparkle(x, y, r, "url(#gd)", 0.9))
    for x, y in ((26.4, 63.4), (39.6, 58.6), (58.6, 62.2), (71.2, 63.4), (35.4, 80.8), (65.6, 80.6)):
        s.append(dot(x, y, 1.15, "url(#gd)", 0.85))
    s.append('</g>')
    # box lid
    s.append('<rect x="16.6" y="39.8" width="62.8" height="9.8" rx="3.2" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#clid)">')
    s.append('<path d="M17 40.8h62" stroke="#fff" stroke-width="2.2" opacity=".3"/>')
    s.append('<rect x="16.6" y="46.4" width="62.8" height="3.2" fill="' + p["dark"] + '" opacity=".45"/>')
    s.append('</g>')
    s.append('<path d="M19.6 49.6h57" stroke="url(#gd)" stroke-width="1.3" opacity=".7"/>')
    # vertical + horizontal ribbon
    s.append('<rect x="43.6" y="40" width="8.8" height="44.4" fill="' + ribbon + '"/>')
    s.append('<path d="M44.6 40.4v43.4" stroke="#fff8e6" stroke-width="1.1" opacity=".6"/>')
    s.append('<path d="M51.6 40.4v43.4" stroke="' + ribbon_edge + '" stroke-width="1" opacity=".55"/>')
    s.append('<rect x="17.2" y="59" width="62" height="8.4" fill="' + ribbon + '"/>')
    s.append('<path d="M17.6 59.8h60.8" stroke="#fff8e6" stroke-width="1.1" opacity=".6"/>')
    s.append('<path d="M17.6 66.2h60.8" stroke="' + ribbon_edge + '" stroke-width="1" opacity=".55"/>')
    # ribbon crossing shadow
    s.append('<rect x="43.6" y="59" width="8.8" height="8.4" fill="#000" opacity=".12"/>')
    # bow: tails, loops, knot
    s.append('<path d="M47 33.4C43.6 38.2 36.8 41.6 31.8 47.4l4.8 2.4c4.4-5.2 9.4-8.6 13.6-12.2z" fill="' + ribbon + '"/>')
    s.append('<path d="M49 33.4c3.4 4.8 10.2 8.2 15.2 14l-4.8 2.4c-4.4-5.2-9.4-8.6-13.6-12.2z" fill="' + ribbon + '"/>')
    s.append('<path d="M48 29.4C40.8 17.6 28.6 17.8 27.4 25.6c-1 6.6 9.4 9.4 20.6 6.2z" fill="' + ribbon + '"/>')
    s.append('<path d="M48 29.4c7.2-11.8 19.4-11.6 20.6-3.8 1 6.6-9.4 9.4-20.6 6.2z" fill="' + ribbon + '"/>')
    s.append('<path d="M29.6 25.4c.4-3.2 4-5.2 8.2-4.6" fill="none" stroke="#fffdf4" stroke-width="1.4" stroke-linecap="round" opacity=".7"/>')
    s.append('<path d="M66.4 25.4c-.4-3.2-4-5.2-8.2-4.6" fill="none" stroke="#fffdf4" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>')
    s.append('<ellipse cx="48" cy="30.4" rx="4.7" ry="5.6" fill="' + ribbon + '"/>')
    s.append('<ellipse cx="48" cy="30.4" rx="4.7" ry="5.6" fill="none" stroke="' + ribbon_edge + '" stroke-width="1" opacity=".6"/>')
    s.append(polish(46.6, 28.6, 1.5, "#fffdf4", 0.8))
    # little star tag on the right ribbon
    s.append('<path d="M58.6 36.2c1.2 2.4 3.4 4.6 4.2 8.4" fill="none" stroke="url(#mg)" stroke-width="1.3" stroke-linecap="round"/>')
    s.append('<g transform="rotate(11 65 52)">')
    s.append('<rect x="58.6" y="44.6" width="13.4" height="16" rx="2.4" fill="#f8efdb" stroke="url(#gd)" stroke-width="1.2"/>')
    s.append('<circle cx="65.3" cy="47.6" r="1.25" fill="' + p["dark"] + '" opacity=".7"/>')
    s.append(sparkle(65.3, 54.2, 4.6, "url(#gd)"))
    s.append('</g>')
    s.append(polish(24.6, 42.4, 3.0, "#fffdf4", 0.55))
    return "".join(s), defs


# ---------------------------------------------------------------------------
# 4. CANDY — wrapped bonbon with pleated foil wrapper ends and glaze stripes
# ---------------------------------------------------------------------------
def candy(p: dict) -> tuple[str, str]:
    body = "M48 36.4C59.4 36.4 69.4 44.6 69.4 55C69.4 65.4 59.4 73.6 48 73.6C36.6 73.6 26.6 65.4 26.6 55C26.6 44.6 36.6 36.4 48 36.4Z"
    defs = (
        f'<clipPath id="c"><path d="{body}"/></clipPath>'
        '<linearGradient id="fanL" x1="1" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="' + p["light"] + '"/><stop offset=".42" stop-color="' + p["base"] + '"/>'
        '<stop offset="1" stop-color="' + p["dark"] + '"/></linearGradient>'
        '<linearGradient id="fanR" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="' + p["light"] + '"/><stop offset=".42" stop-color="' + p["base"] + '"/>'
        '<stop offset="1" stop-color="' + p["dark"] + '"/></linearGradient>'
    )
    fan_l = ("M29 43.6C21.6 36.6 11.4 32.6 7.4 35.4c-2.2 1.8-.8 5.4 1.6 8.2l-2 2.8 3.2 3.2-2.2 3.2 3 3-1.8 3.4 3 3.2-1.8 3.6 3.4 2.4c5.4 1 12.2-4.2 16-9.4z")
    fan_r = "M67 43.6c7.4-7 17.6-11 21.6-8.2 2.2 1.8.8 5.4-1.6 8.2l2 2.8-3.2 3.2 2.2 3.2-3 3 1.8 3.4-3 3.2 1.8 3.6-3.4 2.4c-5.4 1-12.2-4.2-16-9.4z"
    s = []
    s.append(loop())
    # gold bail / tie cap
    s.append('<path d="M43.2 14.4c.3 6.2-2.4 11.8-4.2 18.2 3.4 2.2 14.6 2.2 18 0-1.8-6.4-4.5-12-4.2-18.2z" fill="url(#mg)"/>')
    s.append('<ellipse cx="48" cy="32.2" rx="9.2" ry="2.8" fill="#8a5f27" opacity=".9"/>')
    s.append('<path d="M44.4 18.6c.2-2.4.8-3.6 1.6-4.4" fill="none" stroke="#fff6df" stroke-width="1.3" stroke-linecap="round" opacity=".85"/>')
    # wrapper fans (behind body)
    s.append(f'<path d="{fan_l}" fill="url(#fanL)"/>')
    s.append(f'<path d="{fan_r}" fill="url(#fanR)"/>')
    # pleat folds
    for d in (
        "M27.8 48.4C23.6 44.6 17.6 39.6 11.4 38.6",
        "M26.6 53.4C21.6 51.6 14.6 49.6 9.4 50.2",
        "M26.6 57.2C21.4 58.4 14.6 60.6 9.8 62.8",
        "M28 61.4C24 64.8 18.4 68 13.2 69.8",
        "M68.2 48.4c4.2-3.8 10.2-8.8 16.4-9.8",
        "M69.4 53.4c5-1.8 12-3.8 17.2-3.2",
        "M69.4 57.2c5.2 1.2 12 3.4 16.8 5.6",
        "M68 61.4c4 3.4 9.6 6.6 14.8 8.4",
    ):
        s.append(f'<path d="{d}" fill="none" stroke="{p["dark"]}" stroke-width="1.35" stroke-linecap="round" opacity=".42"/>')
    for d in (
        "M27 45.6c-4.6-3.2-10-6.4-14.2-7.8",
        "M69 45.6c4.6-3.2 10-6.4 14.2-7.8",
    ):
        s.append(f'<path d="{d}" fill="none" stroke="#fff8ec" stroke-width="1.2" stroke-linecap="round" opacity=".5"/>')
    # gold twist ties
    s.append('<rect x="25.4" y="42.6" width="5" height="25" rx="2.5" fill="url(#mg)"/>')
    s.append('<path d="M27.2 45.4v19.4" stroke="#fff7dd" stroke-width="1.1" stroke-linecap="round" opacity=".75"/>')
    s.append('<rect x="65.6" y="42.6" width="5" height="25" rx="2.5" fill="url(#mg)"/>')
    s.append('<path d="M67.4 45.4v19.4" stroke="#fff7dd" stroke-width="1.1" stroke-linecap="round" opacity=".75"/>')
    # candy body
    s.append(f'<path d="{body}" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#c)">')
    # diagonal enamel stripes
    s.append('<g transform="rotate(-27 48 55)">')
    for x, w, col, op in (
        (21, 8.6, p["light"], 0.92), (30.4, 4.4, p["dark"], 0.62), (35.2, 1.8, "#f6d89b", 0.9),
        (38.6, 8.8, p["light"], 0.92), (48, 4.4, p["dark"], 0.62), (52.8, 1.8, "#f6d89b", 0.9),
        (56.2, 8.8, p["light"], 0.92), (65.6, 4.4, p["dark"], 0.62), (70.4, 1.8, "#f6d89b", 0.9),
        (73.8, 8.6, p["light"], 0.92),
    ):
        s.append(f'<rect x="{x}" y="24" width="{w}" height="62" fill="{col}" opacity="{op}"/>')
    s.append('</g>')
    s.append('<ellipse cx="52" cy="74" rx="26" ry="12" fill="url(#sh)"/>')
    s.append('<ellipse cx="36.6" cy="45.6" rx="13" ry="7.6" fill="url(#hl)" transform="rotate(-22 36.6 45.6)"/>')
    s.append('<path d="M61.6 66.6a15 15 0 0 0 7.4-9.4" fill="none" stroke="' + p["light"] + '" stroke-width="2" stroke-linecap="round" opacity=".6"/>')
    s.append('</g>')
    # gloss speculars
    s.append(polish(35.2, 42.6, 3.6, "#fffdf4", 0.9))
    s.append(polish(40.6, 39.8, 1.9, "#fffdf4", 0.9))
    # tiny foil stars on wrapper ends
    s.append(sparkle(16.4, 47.2, 3.4, "url(#gd)", 0.9))
    s.append(sparkle(79.6, 47.2, 3.4, "url(#gd)", 0.9))
    s.append(dot(12.2, 69.8, 1.3, "url(#gd)", 0.85))
    s.append(dot(83.8, 69.8, 1.3, "url(#gd)", 0.85))
    return "".join(s), defs


# ---------------------------------------------------------------------------
# 5. STAR — folded-foil five-point star with bevel facets and sparkle
# ---------------------------------------------------------------------------
def star_points(cx: float, cy: float, R: float, r: float, rot: float = -90.0) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for k in range(5):
        a = math.radians(rot + k * 72)
        pts.append((cx + R * math.cos(a), cy + R * math.sin(a)))
        a2 = math.radians(rot + k * 72 + 36)
        pts.append((cx + r * math.cos(a2), cy + r * math.sin(a2)))
    return pts


def star_path(pts: list[tuple[float, float]]) -> str:
    return "M" + "L".join(f"{n(x)} {n(y)}" for x, y in pts) + "Z"


def star(p: dict) -> tuple[str, str]:
    cx, cy, R, r = 48.0, 55.0, 32.6, 14.8
    outer = star_points(cx, cy, R, r)
    sp = star_path(outer)
    inner = star_points(cx, cy, R * 0.6, r * 0.6)
    defs = f'<clipPath id="c"><path d="{sp}"/></clipPath>'
    s = []
    s.append(loop())
    s.append('<circle cx="48" cy="17.4" r="3.4" fill="url(#mg)"/>')
    s.append(polish(47, 16.2, 1.2, "#fff9ea", 0.9))
    s.append(f'<path d="{sp}" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#c)">')
    # bevel facets: alternate light/dark triangles from centre to the tips
    for k in range(5):
        tip = outer[k * 2]
        nxt = outer[(k * 2 + 1) % 10]
        prv = outer[(k * 2 - 1) % 10]
        s.append(f'<path d="M{n(cx)} {n(cy)}L{n(tip[0])} {n(tip[1])}L{n(prv[0])} {n(prv[1])}Z" fill="#fff" opacity=".16"/>')
        s.append(f'<path d="M{n(cx)} {n(cy)}L{n(tip[0])} {n(tip[1])}L{n(nxt[0])} {n(nxt[1])}Z" fill="{p["dark"]}" opacity=".3"/>')
    s.append('<ellipse cx="56" cy="80" rx="28" ry="15" fill="url(#sh)" opacity=".8"/>')
    s.append('<ellipse cx="34" cy="38" rx="14" ry="12" fill="url(#hl)" transform="rotate(-32 34 38)"/>')
    s.append('<path d="M66 74.6L71 82.2" fill="none" stroke="' + p["light"] + '" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>')
    s.append('</g>')
    # foil edge + inner star + medallion
    s.append(f'<path d="{sp}" fill="none" stroke="url(#gd)" stroke-width="1.9" stroke-linejoin="round"/>')
    s.append(f'<path d="{star_path(inner)}" fill="none" stroke="url(#gd)" stroke-width="1" stroke-linejoin="round" opacity=".65"/>')
    s.append(sparkle(48, 55, 9.6))
    s.append(dot(48, 55, 2.2, "#fff7dd", 0.95))
    for k in range(5):
        ix, iy = outer[(k * 2 - 1) % 10]
        s.append(dot(ix * 0.72 + 48 * 0.28, iy * 0.72 + 55 * 0.28, 1.25, "url(#gd)", 0.9))
    s.append(sparkle(36.4, 34.4, 4.6, "#fffdf4", 0.95))
    s.append(polish(33.4, 42.2, 2.2, "#fffdf4", 0.8))
    s.append(polish(62.8, 41.2, 1.8, "#fffdf4", 0.6))
    return "".join(s), defs


# ---------------------------------------------------------------------------
# 6. SNOWFLAKE — six-arm filigree flake, enamel arms, gold crystal centre
# ---------------------------------------------------------------------------
def snowflake(p: dict) -> tuple[str, str]:
    cx, cy = 48.0, 53.0
    defs = (
        '<linearGradient id="ag" gradientUnits="userSpaceOnUse" x1="18" y1="18" x2="78" y2="88">'
        '<stop offset="0" stop-color="' + p["light"] + '"/><stop offset=".45" stop-color="' + p["base"] + '"/>'
        '<stop offset="1" stop-color="' + p["dark"] + '"/></linearGradient>'
        '<linearGradient id="ag2" gradientUnits="userSpaceOnUse" x1="18" y1="18" x2="78" y2="88">'
        '<stop offset="0" stop-color="#fffdf4" stop-opacity=".9"/><stop offset=".55" stop-color="' + p["light"] + '" stop-opacity=".65"/>'
        '<stop offset="1" stop-color="' + p["base"] + '" stop-opacity=".2"/></linearGradient>'
        '<clipPath id="c"><circle cx="48" cy="53" r="13.2"/></clipPath>'
    )
    arms_main: list[str] = []
    arms_shadow: list[str] = []
    arms_hi: list[str] = []
    arms_gold: list[str] = []
    branches: list[str] = []
    branch_shadow: list[str] = []
    tips: list[tuple[float, float]] = []
    for k in range(6):
        ang = -90 + k * 60
        a = math.radians(ang)
        ux, uy = math.cos(a), math.sin(a)
        # main arm from r=11 to r=32
        x0, y0 = cx + ux * 11, cy + uy * 11
        x1, y1 = cx + ux * 32, cy + uy * 32
        arms_main.append(f"M{n(x0)} {n(y0)}L{n(x1)} {n(y1)}")
        arms_shadow.append(f"M{n(x0)} {n(y0)}L{n(x1)} {n(y1)}")
        arms_hi.append(f"M{n(cx + ux * 13)} {n(cy + uy * 13)}L{n(cx + ux * 29.4)} {n(cy + uy * 29.4)}")
        arms_gold.append(f"M{n(cx + ux * 17.5)} {n(cy + uy * 17.5)}L{n(cx + ux * 26.5)} {n(cy + uy * 26.5)}")
        tips.append((cx + ux * 32, cy + uy * 32))
        # side branches: two pairs
        for r0, ln, spread in ((15.4, 8.2, 54), (23.4, 6.4, 52)):
            bx, by = cx + ux * r0, cy + uy * r0
            for sgn in (-1, 1):
                ab = math.radians(ang + sgn * spread)
                ex, ey = bx + math.cos(ab) * ln, by + math.sin(ab) * ln
                branches.append(f"M{n(bx)} {n(by)}L{n(ex)} {n(ey)}")
                branch_shadow.append(f"M{n(bx)} {n(by)}L{n(ex)} {n(ey)}")
                # gold seed at branch tip
                if r0 > 20:
                    tips.append((ex, ey))
    s = []
    s.append(loop())
    s.append('<circle cx="48" cy="17.3" r="3.2" fill="url(#mg)"/>')
    s.append(polish(47, 16.2, 1.15, "#fff9ea", 0.9))
    # shadow under-strokes for depth
    s.append('<g fill="none" stroke-linecap="round" stroke-linejoin="round">')
    s.append(f'<path d="{"".join(arms_shadow)}" stroke="{p["dark"]}" stroke-width="6.8" opacity=".55"/>')
    s.append(f'<path d="{"".join(branch_shadow)}" stroke="{p["dark"]}" stroke-width="4.6" opacity=".55"/>')
    s.append('</g>')
    # enamel arms
    s.append('<g fill="none" stroke-linecap="round" stroke-linejoin="round">')
    s.append(f'<path d="{"".join(arms_main)}" stroke="url(#ag)" stroke-width="5.4"/>')
    s.append(f'<path d="{"".join(branches)}" stroke="url(#ag)" stroke-width="3.6"/>')
    s.append(f'<path d="{"".join(arms_hi)}" stroke="url(#ag2)" stroke-width="1.5"/>')
    s.append(f'<path d="{"".join(arms_gold)}" stroke="url(#gd)" stroke-width="1.25" opacity=".9"/>')
    s.append('</g>')
    # gold seed tips
    for (x, y) in tips:
        s.append(dot(x, y, 2.05, "url(#mg)"))
        s.append(polish(x - 0.6, y - 0.7, 0.7, "#fffdf4", 0.9))
    # centre medallion: enamel hexagon with gold rim + foil star
    hexpts = []
    for k in range(6):
        a = math.radians(-90 + k * 60)
        hexpts.append((cx + 12.6 * math.cos(a), cy + 12.6 * math.sin(a)))
    hexpath = "M" + "L".join(f"{n(x)} {n(y)}" for x, y in hexpts) + "Z"
    s.append(f'<path d="{hexpath}" fill="url(#bg)"/>')
    s.append('<g clip-path="url(#c)">')
    s.append('<ellipse cx="43" cy="48" rx="8" ry="6" fill="url(#hl)" transform="rotate(-28 43 48)"/>')
    s.append('<ellipse cx="50" cy="63" rx="12" ry="8" fill="url(#sh)"/>')
    s.append('</g>')
    s.append(f'<path d="{hexpath}" fill="none" stroke="url(#gd)" stroke-width="2.2" stroke-linejoin="round"/>')
    s.append('<circle cx="48" cy="53" r="7.4" fill="#0b211b" opacity=".28"/>')
    s.append(sparkle(48, 53, 8.4))
    s.append(dot(48, 53, 2.1, "#fff7dd", 0.95))
    s.append(sparkle(37.2, 37.8, 3.6, "#fffdf4", 0.9))
    s.append(polish(35.4, 45, 1.7, "#fffdf4", 0.75))
    return "".join(s), defs


BUILDERS = {
    "ball": ball,
    "bell": bell,
    "gift": gift,
    "candy": candy,
    "star": star,
    "snowflake": snowflake,
}


def render(shape: str, color: str) -> str:
    pal = PALETTES[color]
    content, extra_defs = BUILDERS[shape](pal)
    defs = common_defs(pal)
    # merge clip/extra defs into the main <defs>
    extra = extra_defs.strip()
    if extra.startswith("<clipPath") or extra.startswith("<linearGradient"):
        # wrap multiple top-level nodes as-is (they are valid inside <defs>)
        merged = defs[:-7] + extra + "</defs>"
    else:
        merged = defs[:-7] + extra + "</defs>"
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96" fill="none">'
        f"<title>{shape.title()} ornament, {color}</title>"
        f"{merged}{content}</svg>\n"
    )


def main() -> None:
    total = 0
    for shape in SHAPES:
        for color in COLORS:
            svg = render(shape, color)
            path = OUT / f"{shape}-{color}.svg"
            path.write_text(svg, encoding="utf-8")
            size = path.stat().st_size
            total += size
            if size > 8 * 1024:
                print(f"WARNING {path.name}: {size} bytes (> 8KB)")
    print(f"wrote {len(SHAPES) * len(COLORS)} ornaments, total {total / 1024:.1f} KB, avg {total / 36 / 1024:.2f} KB")


if __name__ == "__main__":
    main()
