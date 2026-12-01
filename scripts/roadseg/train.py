"""Road segmenter for the region art: a small U-Net that marks road pixels.

Labels come only from our own data: the region art, our own tracer (see export.ts) and
our hand annotations (annotations.json). LogiWaze is never read here; it is only a local
score afterwards (scripts/compare-roads.ts). See README.md for the full recipe.

  python train.py train [--steps N] [--batch N] [--prev DIR] [--all] [--model FILE]
  python train.py predict [--model FILE] [--out DIR]

--prev names the previous round's masks (a folder in .data-cache/roadseg/): where that
model and our loose tracer agree, the line is a road label too. --all also trains on the
held-out regions. Inputs, models and masks live in .data-cache/roadseg/ (gitignored).
"""

import argparse
import json
import os
import random
import sys
import time

import numpy as np
import psutil
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from scipy.ndimage import distance_transform_edt, maximum_filter, uniform_filter

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, "..", "..", ".data-cache", "roadseg")
DATA = os.path.join(WORK, "data")
HOLDOUT = [
    "WestgateHex",
    "ReachingTrailHex",
    "HeartlandsHex",
    "KalokaiHex",
    "UmbralWildwoodHex",
]
CROP = 256
_ANN = json.load(open(os.path.join(HERE, "annotations.json")))
NOT_ROADS = _ANN["regions"]
NO_SELF_TRAINING = set(_ANN.get("noSelfTraining", []))
try:
    import torch_directml  # AMD/Intel GPUs on Windows

    DEV = torch_directml.device()
except ImportError:
    DEV = torch.device("cuda" if torch.cuda.is_available() else "cpu")


def load_region(name, prev_dir=None):
    d = os.path.join(DATA, name)
    art = np.asarray(Image.open(os.path.join(d, "art.png")).convert("RGBA"))
    m = lambda f: np.asarray(Image.open(os.path.join(d, f)).convert("L")) > 0
    inside = art[..., 3] == 255
    rgb = art[..., :3].astype(np.float32) / 255.0
    rgb[~inside] = 0
    x = np.concatenate([rgb, inside[..., None].astype(np.float32)], axis=2)
    prob = None
    prev = prev_dir and os.path.join(prev_dir, f"{name}.png")
    if prev and os.path.exists(prev) and name not in NO_SELF_TRAINING:
        prob = np.asarray(Image.open(prev).convert("L")) / 255.0
    neg = np.zeros(inside.shape, bool)
    boxes = np.zeros(inside.shape, bool)
    for line in NOT_ROADS.get(name, []):
        if "box" in line:
            x0, y0, x1, y1 = line["box"]
            boxes[y0 : y1 + 1, x0 : x1 + 1] = True
            continue
        pts = np.array(line["points"])
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            n = int(np.ceil(np.hypot(x1 - x0, y1 - y0) * 2)) + 1
            xs = np.clip(np.linspace(x0, x1, n).astype(int), 0, neg.shape[1] - 1)
            ys = np.clip(np.linspace(y0, y1, n).astype(int), 0, neg.shape[0] - 1)
            neg[ys, xs] = True
    if neg.any():
        neg = distance_transform_edt(~neg) <= 4  # a band around each annotated line
    neg |= boxes
    return x.transpose(2, 0, 1), m("strict.png"), m("traced.png"), m("weak.png"), inside, prob, neg


def make_target(x, strict, loose, weak, inside, prob=None, neg=None):
    """Our own labels: strict tracer lines are roads, unless the art there is bluish
    (canals, water); pixels with any road evidence are left unlabelled."""
    # Judge colour on the centre lines only, then spread each line pixel's verdict over
    # the band around it. Road centres are red-heavy (blue - red <= -12/255 at the 90th
    # percentile, snow included); canal and water centres reach >= 0.
    blue = uniform_filter(x[2] - x[0], 3)
    d_s, (iy, ix) = distance_transform_edt(~strict, return_indices=True)
    d_l, (ly, lx) = distance_transform_edt(~loose, return_indices=True)
    wet_s = blue[iy, ix] > 0
    unsure_s = blue[iy, ix] > -8 / 255
    wet_l = blue[ly, lx] > -8 / 255
    near_weak = distance_transform_edt(~weak) <= 2
    pos = (d_s <= 2) & ~unsure_s
    if prob is not None:
        # Self-training: where the previous round's model and our loose tracer agree,
        # it is a road.
        pos |= (d_l <= 2) & ~wet_l & (maximum_filter(prob, 5) >= 0.7)
    pos &= ~((d_s <= 2) & wet_s)
    y = pos.astype(np.float32)
    w = np.ones_like(y)
    unsure = (d_s <= 6) | (d_l <= 4) | near_weak
    w[unsure & (y == 0)] = 0
    w[pos] = 1
    w[(d_s <= 2) & wet_s] = 1  # strict line over water-coloured art: a negative
    if neg is not None and neg.any():
        # Hand-annotated lines that are not roads (e.g. trenches): a firm negative band.
        y[neg] = 0
        w[neg] = 1
    w[~inside] = 0
    return y, w


def block(cin, cout):
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, padding=1),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
        nn.Conv2d(cout, cout, 3, padding=1),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
    )


class UNet(nn.Module):
    def __init__(self, c=(32, 64, 128, 256, 256)):
        super().__init__()
        self.downs = nn.ModuleList()
        cin = 4
        for ch in c:
            self.downs.append(block(cin, ch))
            cin = ch
        self.ups = nn.ModuleList()
        for i in range(len(c) - 1, 0, -1):
            self.ups.append(block(c[i] + c[i - 1], c[i - 1]))
        self.head = nn.Conv2d(c[0], 1, 1)

    def forward(self, x):
        skips = []
        for i, d in enumerate(self.downs):
            if i > 0:
                x = F.max_pool2d(x, 2)
            x = d(x)
            skips.append(x)
        for u, s in zip(self.ups, reversed(skips[:-1])):
            x = F.interpolate(x, scale_factor=2, mode="nearest")
            x = u(torch.cat([x, s], 1))
        return self.head(x)


def augment(x, y, w):
    k = random.randrange(4)
    x, y, w = np.rot90(x, k, (1, 2)), np.rot90(y, k), np.rot90(w, k)
    if random.random() < 0.5:
        x, y, w = x[:, :, ::-1], y[:, ::-1], w[:, ::-1]
    x = x.copy()
    if random.random() < 0.3:
        # Swap light and dark tones: some regions draw roads light on dark, others dark
        # on light (Deadlands, snow).
        inside = x[3] > 0
        if inside.any():
            for ch in range(3):
                v = x[ch][inside]
                lo, hi = np.percentile(v, 5), np.percentile(v, 95)
                x[ch] = np.clip(lo + hi - x[ch], 0, 1) * x[3]
    # Mild colour jitter on RGB inside the hex.
    gain = np.random.uniform(0.9, 1.1, (3, 1, 1)).astype(np.float32)
    bias = np.random.uniform(-0.04, 0.04, (3, 1, 1)).astype(np.float32)
    x[:3] = np.clip(x[:3] * gain + bias, 0, 1) * x[3:4]
    return x, y.copy(), w.copy()


def sample(regions, n):
    xs, ys, ws = [], [], []
    while len(xs) < n:
        x, y, w = random.choice(regions)
        h, wd = y.shape
        for _ in range(20):
            r = random.randrange(h - CROP)
            c = random.randrange(wd - CROP)
            wy = w[r : r + CROP, c : c + CROP]
            if wy.mean() < 0.3:
                continue
            if random.random() < 0.7 and y[r : r + CROP, c : c + CROP].sum() < 200:
                continue
            break
        a, b, cw = augment(
            x[:, r : r + CROP, c : c + CROP],
            y[r : r + CROP, c : c + CROP],
            w[r : r + CROP, c : c + CROP],
        )
        xs.append(a)
        ys.append(b)
        ws.append(cw)
    return np.stack(xs), np.stack(ys)[:, None], np.stack(ws)[:, None]


_BUFFERS = {}


def to_device(name, arr):
    """Copies into a reused device tensor: a new .to(DEV) per step grows DirectML memory."""
    buf = _BUFFERS.get(name)
    if buf is None or tuple(buf.shape) != arr.shape:
        buf = torch.zeros(arr.shape, dtype=torch.float32, device=DEV)
        _BUFFERS[name] = buf
    buf.copy_(torch.from_numpy(np.ascontiguousarray(arr)))
    return buf


def pad16(x):
    h, w = x.shape[-2:]
    ph, pw = (-h) % 16, (-w) % 16
    return F.pad(x, (0, pw, 0, ph)), h, w


TILE = 512
MARGIN = 32


def predict_region(model, x):
    """Fixed-size square tiles, each run as a batch of its 8 dihedral views."""
    _, h, w = x.shape
    H = -(-h // TILE) * TILE
    W = -(-w // TILE) * TILE
    big = np.zeros((x.shape[0], H + 2 * MARGIN, W + 2 * MARGIN), np.float32)
    big[:, MARGIN : MARGIN + h, MARGIN : MARGIN + w] = x
    out = np.zeros((H, W), np.float32)
    S = TILE + 2 * MARGIN
    with torch.no_grad():
        for r in range(0, H, TILE):
            for c in range(0, W, TILE):
                t = big[:, r : r + S, c : c + S]
                views = []
                for k in range(4):
                    v = np.rot90(t, k, (1, 2))
                    views += [v, v[:, :, ::-1]]
                batch = torch.from_numpy(np.ascontiguousarray(np.stack(views)))
                o = torch.sigmoid(model(batch.to(DEV))).cpu().numpy()[:, 0]
                acc = np.zeros((S, S), np.float32)
                for i in range(8):
                    v = o[i][:, ::-1] if i % 2 else o[i]
                    acc += np.rot90(v, -(i // 2))
                out[r : r + TILE, c : c + TILE] = (acc / 8)[
                    MARGIN : MARGIN + TILE, MARGIN : MARGIN + TILE
                ]
    return out[:h, :w]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["train", "predict"])
    ap.add_argument("--steps", type=int, default=3000)
    ap.add_argument("--batch", type=int, default=12)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--prev", help="previous round's masks, in .data-cache/roadseg/")
    ap.add_argument("--model", default=os.path.join(WORK, "model.pt"))
    ap.add_argument("--out", default=os.path.join(WORK, "masks"))
    a = ap.parse_args()

    names = sorted(os.listdir(DATA))
    if a.mode == "predict":
        model = UNet().to(DEV)
        model.load_state_dict(torch.load(a.model, map_location="cpu"))
        model.eval()
        for n in names:
            x, _, _, _, inside, _, _ = load_region(n)
            p = predict_region(model, x) * inside
            out = os.path.join(a.out, f"{n}.png")
            os.makedirs(os.path.dirname(out), exist_ok=True)
            Image.fromarray((p * 255).round().astype(np.uint8)).save(out)
            print(n, flush=True)
        return

    random.seed(1)
    np.random.seed(1)
    torch.manual_seed(1)
    train, train_n = [], []
    for n in names:
        if n in HOLDOUT and not a.all:
            continue
        x, strict, loose, weak, inside, prob, neg = load_region(
            n, a.prev and os.path.join(WORK, a.prev)
        )
        y, w = make_target(x, strict, loose, weak, inside, prob, neg)
        train.append((x, y, w))
        train_n.append(n)
    print(f"train {len(train_n)} regions, held out {[] if a.all else HOLDOUT}", flush=True)

    model = UNet().to(DEV)
    opt = torch.optim.Adam(model.parameters(), lr=2e-3)
    t0 = time.time()
    for step in range(1, a.steps + 1):
        lr = 2e-3 * 0.5 * (1 + np.cos(np.pi * step / a.steps))
        for g in opt.param_groups:
            g["lr"] = lr
        xn, yn, wn = sample(train, a.batch)
        x, y, w = to_device("x", xn), to_device("y", yn), to_device("w", wn)
        logit = model(x)
        bce = F.binary_cross_entropy_with_logits(logit, y, reduction="none")
        p = torch.sigmoid(logit)
        inter = (p * y * w).sum()
        dice = 1 - (2 * inter + 1) / ((p * w).sum() + (y * w).sum() + 1)
        loss = (bce * w).sum() / w.sum().clamp(min=1) + dice
        opt.zero_grad()
        loss.backward()
        opt.step()
        if step % 100 == 0:
            mem = psutil.Process().memory_info().private / 2**30
            print(f"step {step} loss {loss.item():.4f} {time.time() - t0:.0f}s {mem:.1f} GB", flush=True)
        if step % 1000 == 0 or step == a.steps:
            torch.save(model.state_dict(), a.model)


if __name__ == "__main__":
    sys.exit(main())
