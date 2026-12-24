#!/usr/bin/env python3
"""画社交预览图 site/img/og.png（1200×630，信笺样式）。

字句全取自首页：书名「印光法师文钞」与副题「文白对照 · 闻思修学」，不用照片、不用题词。
主字放在正中的方形之内——微信等处会把横图裁成方图。
用站内自托管的宋体切片，不依赖系统字体；需 Pillow、fonttools、brotli。
"""
import io
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = []
for f in sorted((ROOT / "site/font/noto").glob("*.woff2")):
  t = TTFont(f)
  cmap = set(t.getBestCmap())
  t.flavor = None
  buf = io.BytesIO()
  t.save(buf)
  FONTS.append((cmap, buf.getvalue()))

S = 2                                    # 两倍画，缩回来更匀净
W, H = 1200 * S, 630 * S
PAPER, INK, INK2, CIN, RULE = "#f6f1e6", "#322a1e", "#5f523e", "#b03a26", "#e2b9a9"


def font(ch: str, size: int, weight: int):
  for cmap, data in FONTS:
    if ord(ch) in cmap:
      f = ImageFont.truetype(io.BytesIO(data), size)
      try:
        f.set_variation_by_axes([weight])
      except OSError:
        pass
      return f
  raise SystemExit(f"字体切片里没有「{ch}」")


img = Image.new("RGB", (W, H), PAPER)
d = ImageDraw.Draw(img)


def column(text: str, cx: float, top: float, size: int, step: float, color: str, weight: int) -> None:
  for i, ch in enumerate(text):
    if ch == " ":
      continue
    d.text((cx, top + step * i + size / 2), ch, font=font(ch, size, weight), fill=color, anchor="mm")


m = 40 * S
d.rectangle([m, m, W - m, H - m], outline=CIN, width=3 * S)
d.rectangle([m + 9 * S, m + 9 * S, W - m - 9 * S, H - m - 9 * S], outline=CIN, width=S)
cw = 102 * S                              # 界栏：以正中为轴左右各五道
for k in range(-5, 6):
  x = W / 2 + (k + .5) * cw if k < 5 else None
  if x and m + 40 * S < x < W - m - 40 * S:
    d.line([x, m + 9 * S, x, H - m - 9 * S], fill=RULE, width=S)

column("印光法师文钞", W / 2, 84 * S, 70 * S, 79 * S, INK, 700)
column("文白对照", W / 2 - cw, 120 * S, 27 * S, 42 * S, INK2, 500)
column("闻思修学", W / 2 - cw, 320 * S, 27 * S, 42 * S, INK2, 500)
sx, sy, ss = W / 2 - cw, 504 * S, 54 * S      # 朱印「文钞」
d.rectangle([sx - ss / 2, sy, sx + ss / 2, sy + ss], fill=CIN)
d.rectangle([sx - ss / 2 + 4 * S, sy + 4 * S, sx + ss / 2 - 4 * S, sy + ss - 4 * S], outline=PAPER, width=S)
column("文钞", sx, sy + 7 * S, 19 * S, 20 * S, PAPER, 600)

img = img.resize((1200, 630), Image.LANCZOS)
out = ROOT / "site/img/og.png"
img.save(out, optimize=True)
print(out, out.stat().st_size)
