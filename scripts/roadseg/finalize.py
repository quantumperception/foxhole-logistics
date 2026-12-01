"""Final road masks: the per-pixel minimum of the given rounds' masks (a road needs every
model to agree), plus the hand annotations in annotations.json applied directly: hand-
traced roads painted in (5 px wide), "no road" boxes cleared. Writes 1-bit PNGs (road at
probability >= 0.5) to scripts/roadseg/masks/, which scripts/build-roads-from-art.ts reads.

  python finalize.py masks-r2 masks-r3 masks-r4   (folders in .data-cache/roadseg/)
"""

import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, "..", "..", ".data-cache", "roadseg")
ann = json.load(open(os.path.join(HERE, "annotations.json")))
srcs = [os.path.join(WORK, d) for d in sys.argv[1:]]
out = os.path.join(HERE, "masks")
os.makedirs(out, exist_ok=True)
for f in sorted(os.listdir(srcs[0])):
    name = f[:-4]
    m = np.min([np.asarray(Image.open(os.path.join(d, f)).convert("L")) for d in srcs], axis=0)
    img = Image.fromarray(np.where(m >= 128, 255, 0).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    for item in ann["regions"].get(name, []):
        if "box" in item:
            draw.rectangle(item["box"], fill=0)
    for item in ann.get("roads", {}).get(name, []):
        draw.line([tuple(p) for p in item["points"]], fill=255, width=5, joint="curve")
    img.convert("1", dither=Image.Dither.NONE).save(os.path.join(out, f), optimize=True)
print(out)
