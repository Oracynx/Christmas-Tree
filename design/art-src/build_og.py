#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the 1200x630 social share card (og-card.png).

Composes the original tree.svg + 19 ornaments from the 36-piece set, the brand
mark and the self-hosted Noto Serif SC subset into a single old-greeting-card
layout, then screenshots it with local Chrome and optimises the PNG.

Run:  python design/art-src/build_og.py
"""
from __future__ import annotations

import base64
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "design" / "art-src"
OUT_DIR = ROOT / "design" / "artisan"
OUT_DIR.mkdir(parents=True, exist_ok=True)
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

font_b64 = base64.b64encode((ROOT / "apps/web/public/assets/fonts/noto-serif-sc-display.woff2").read_bytes()).decode("ascii")

# 19 ornaments placed on real slots (percent of the 4:5 stage), balanced shapes/colours.
ORNAMENTS = [
    ("bell", "crimson", 50, 35, -4, 0.93),
    ("ball", "ivory", 62, 35, 5, 0.9),
    ("snowflake", "sky", 32, 42, -5, 0.96),
    ("gift", "gold", 57, 42, 3, 0.96),
    ("ball", "blush", 38, 49, 6, 0.98),
    ("star", "emerald", 50, 49, -4, 1.0),
    ("ball", "gold", 68, 49, -6, 0.96),
    ("snowflake", "gold", 45, 56, 4, 1.02),
    ("ball", "crimson", 65, 56, -5, 1.0),
    ("star", "ivory", 35, 63, 6, 1.02),
    ("ball", "blush", 55, 63, -4, 1.04),
    ("snowflake", "emerald", 72, 63, 5, 1.0),
    ("ball", "sky", 31, 70, -5, 1.04),
    ("gift", "emerald", 60, 70, 4, 1.04),
    ("snowflake", "blush", 40, 77, -4, 1.05),
    ("ball", "gold", 70, 77, 5, 1.05),
    ("bell", "gold", 27, 84, -6, 1.06),
    ("star", "crimson", 55, 84, 4, 1.06),
    ("gift", "sky", 73, 84, -3, 1.06),
]

orn_html = []
for shape, color, x, y, rot, scale in ORNAMENTS:
    orn_html.append(
        f'<img class="orn" src="../../apps/web/public/assets/ornaments/{shape}-{color}.svg" '
        f'style="left:{x}%;top:{y}%;transform:translate(-50%,-50%) rotate({rot}deg) scale({scale})" alt="">'
    )

# decorative sparkles / snow, drawn in card coordinates
sparkles = [
    (628, 92, 7, 0.75), (612, 522, 5.5, 0.55), (1146, 96, 6, 0.65), (1152, 560, 5, 0.5),
    (660, 300, 4.2, 0.45), (1172, 300, 4.6, 0.5), (724, 44, 3.6, 0.5), (1094, 42, 3.4, 0.45),
    (88, 556, 4.6, 0.5), (520, 570, 3.6, 0.4), (548, 70, 3.4, 0.4), (704, 604, 2.8, 0.4),
]
snow = [
    (654, 140, 1.8), (704, 210, 1.4), (676, 420, 1.6), (1128, 180, 1.6), (1106, 470, 1.4),
    (1160, 386, 1.5), (736, 500, 1.4), (1090, 560, 1.6), (620, 404, 1.2), (980, 96, 1.4),
    (860, 60, 1.2), (806, 520, 1.4), (590, 200, 1.3), (1180, 232, 1.2), (520, 610, 1.4),
    (140, 590, 1.2), (980, 610, 1.5), (760, 330, 1.1),
]
deco = []
for x, y, r, op in sparkles:
    q = r * 0.14
    deco.append(
        f'<path d="M{x} {y - r}Q{x + q} {y - q} {x + r} {y}Q{x + q} {y + q} {x} {y + r}'
        f'Q{x - q} {y + q} {x - r} {y}Q{x - q} {y - q} {x} {y - r}Z" fill="#fff4d6" opacity="{op}"/>'
    )
for x, y, r in snow:
    deco.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#f4efdf" opacity="0.38"/>')

html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Christmas Tree · OG card</title>
<style>
  @font-face {{
    font-family: 'CT Serif';
    src: url(data:font/woff2;base64,{font_b64}) format('woff2');
    font-weight: 400 700;
    font-style: normal;
  }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #061511; }}
  .card {{
    position: relative; width: 1200px; height: 630px; overflow: hidden;
    background:
      radial-gradient(720px 560px at 76% 36%, rgba(246, 216, 155, 0.22), rgba(246, 216, 155, 0) 66%),
      radial-gradient(900px 760px at 76% 42%, #1e503c 0%, #153c2e 28%, #0d2a21 52%, #081c16 76%, #04110e 100%);
    color: #fbf6ea;
  }}
  .vignette {{
    position: absolute; inset: 0; pointer-events: none;
    background:
      radial-gradient(110% 100% at 48% 44%, rgba(0,0,0,0) 48%, rgba(2,10,8,0.52) 100%),
      linear-gradient(90deg, rgba(4,15,12,0.62) 0%, rgba(4,15,12,0.28) 38%, rgba(4,15,12,0) 62%);
  }}
  .grain {{
    position: absolute; inset: 0; pointer-events: none; opacity: 0.5; mix-blend-mode: overlay;
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.82' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='180' height='180' filter='url(%23n)' opacity='.42'/></svg>");
  }}
  .frame {{
    position: absolute; inset: 22px; border: 1px solid rgba(236, 194, 122, 0.32); border-radius: 5px;
    pointer-events: none;
  }}
  .frame::before {{
    content: ''; position: absolute; inset: 7px; border: 1px solid rgba(236, 194, 122, 0.11); border-radius: 3px;
  }}
  .frame i {{
    position: absolute; width: 5px; height: 5px; background: #dfae5c; transform: rotate(45deg); opacity: 0.8;
  }}
  .frame i.tl {{ top: -3px; left: -3px; }}
  .frame i.tr {{ top: -3px; right: -3px; }}
  .frame i.bl {{ bottom: -3px; left: -3px; }}
  .frame i.br {{ bottom: -3px; right: -3px; }}

  .left {{ position: absolute; left: 88px; top: 82px; width: 574px; z-index: 4; }}
  .eyebrow {{
    display: flex; align-items: center; gap: 13px; margin-bottom: 26px;
    font-family: Georgia, 'Times New Roman', serif; font-size: 15px; letter-spacing: 0.36em;
    color: #ecc27a; text-transform: uppercase;
  }}
  .eyebrow svg {{ flex: none; }}
  h1 {{
    margin: 0 0 24px; font-family: Georgia, 'Times New Roman', serif; font-weight: 400;
    font-size: 85px; line-height: 0.98; letter-spacing: 0.004em; white-space: nowrap;
    background: linear-gradient(180deg, #fffbf2 0%, #f9e9c7 42%, #f0ce8e 72%, #dfae5c 100%);
    -webkit-background-clip: text; background-clip: text; color: transparent;
    filter: drop-shadow(0 4px 16px rgba(0, 0, 0, 0.38));
  }}
  .rule {{ display: flex; align-items: center; gap: 12px; width: 300px; margin: 0 0 24px; }}
  .rule span {{ height: 1px; flex: 1; background: linear-gradient(90deg, rgba(223,174,92,0), rgba(223,174,92,0.85), rgba(223,174,92,0)); }}
  .rule svg {{ flex: none; }}
  .cn {{
    margin: 0 0 26px; font-family: 'CT Serif', 'Songti SC', 'SimSun', serif; font-weight: 600;
    font-size: 57px; line-height: 1.22; letter-spacing: 0.055em;
    background: linear-gradient(180deg, #fffaf0 0%, #f8e8c8 52%, #efcf94 100%);
    -webkit-background-clip: text; background-clip: text; color: transparent;
    filter: drop-shadow(0 3px 14px rgba(0, 0, 0, 0.36));
  }}
  .lead {{
    margin: 0; font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
    font-size: 19px; line-height: 1.95; letter-spacing: 0.045em; color: #b9c6b3;
  }}
  .foot {{ display: flex; align-items: center; gap: 14px; margin-top: 44px; }}
  .foot img {{ width: 34px; height: 34px; display: block; }}
  .foot .brand {{ font-family: 'CT Serif', serif; font-weight: 600; font-size: 19px; letter-spacing: 0.26em; color: #f3e7cd; }}
  .foot .bar {{ width: 1px; height: 15px; background: rgba(236, 194, 122, 0.38); }}
  .foot .greet {{ font-family: 'CT Serif', serif; font-weight: 500; font-size: 13px; letter-spacing: 0.25em; color: #d8b67a; }}

  .arch {{
    position: absolute; right: 46px; top: 30px; width: 496px; height: 570px; z-index: 2;
    border-radius: 248px 248px 30px 30px; overflow: hidden;
    background:
      radial-gradient(360px 330px at 50% 27%, rgba(255, 238, 198, 0.32), rgba(255, 238, 198, 0) 68%),
      linear-gradient(180deg, #1f513e 0%, #163f31 38%, #0c2a21 74%, #071c16 100%);
    border: 1px solid rgba(236, 194, 122, 0.42);
    box-shadow: inset 0 0 80px rgba(0, 0, 0, 0.42), 0 34px 90px rgba(0, 0, 0, 0.48);
  }}
  .arch::after {{
    content: ''; position: absolute; inset: 9px; border-radius: 239px 239px 23px 23px;
    border: 1px solid rgba(236, 194, 122, 0.14); pointer-events: none; z-index: 6;
  }}
  .stage {{ position: absolute; left: 28px; top: 12px; width: 440px; height: 550px; }}
  .stage > img.tree {{ width: 100%; height: 100%; display: block; }}
  .orn {{
    position: absolute; width: 40px; height: 40px; display: block;
    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.42));
  }}
  .arch-floor {{
    position: absolute; left: 12%; right: 12%; bottom: 8px; height: 30px;
    background: radial-gradient(50% 50% at 50% 50%, rgba(0, 0, 0, 0.6), transparent 72%);
    filter: blur(6px); z-index: 1;
  }}
  .deco {{ position: absolute; inset: 0; z-index: 5; pointer-events: none; }}
  .arch-glow {{
    position: absolute; left: 50%; top: -40px; width: 360px; height: 300px; transform: translateX(-50%);
    background: radial-gradient(50% 50% at 50% 50%, rgba(255, 240, 205, 0.34), transparent 70%);
    z-index: 3; pointer-events: none;
  }}
  .arch > .stage {{ z-index: 4; }}
</style>
</head>
<body>
<div class="card">
  <div class="vignette"></div>
  <div class="arch">
    <div class="arch-glow"></div>
    <div class="arch-floor"></div>
    <div class="stage">
      <img class="tree" src="../artisan/tree.svg" alt="">
      {''.join(orn_html)}
    </div>
  </div>
  <div class="left">
    <div class="eyebrow">
      <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.6l2.6 6.6 7.1.5-5.4 4.5 1.7 6.9L12 16.4 6 20.1l1.7-6.9L2.3 8.7l7.1-.5z" fill="#ecc27a"/></svg>
      A TREE OF WISHES
    </div>
    <h1>Christmas Tree</h1>
    <div class="rule">
      <span></span>
      <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.6l2.6 6.6 7.1.5-5.4 4.5 1.7 6.9L12 16.4 6 20.1l1.7-6.9L2.3 8.7l7.1-.5z" fill="#dfae5c"/></svg>
      <span></span>
    </div>
    <div class="cn">把祝福，留在时间里</div>
    <p class="lead">种下一棵只属于你的圣诞树，<br>把想说的话挂上枝头。</p>
    <div class="foot">
      <img src="../../apps/web/public/assets/mark.svg" alt="">
      <span class="brand">圣诞树</span>
      <span class="bar"></span>
      <span class="greet">圣诞快乐 · 平安喜乐</span>
    </div>
  </div>
  <div class="frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
  <div class="grain"></div>
  <svg class="deco" viewBox="0 0 1200 630" aria-hidden="true">{''.join(deco)}</svg>
</div>
</body>
</html>
"""

html_path = SRC / "og-card.html"
html_path.write_text(html, encoding="utf-8")
print(f"wrote {html_path}")

raw = OUT_DIR / "og-card-raw.png"
url = "file:///" + str(html_path).replace("\\", "/")
subprocess.run(
    [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
     "--window-size=1200,630", f"--screenshot={raw}", url],
    check=True,
)
from PIL import Image

im = Image.open(raw).convert("RGB")
print("raw size:", im.size)
final = OUT_DIR / "og-card.png"
# FASTOCTREE keeps the reds/golds vivid and compresses the painterly gradients well.
q = im.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
q.save(final, optimize=True)
print(f"palette 256 (FASTOCTREE): {final.stat().st_size / 1024:.1f} KB")
raw.unlink(missing_ok=True)
