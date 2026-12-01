# Road segmenter

The published road graph (`public/map/roads.bin`) is traced from `masks/`: one 1-bit PNG
per region, white where a small U-Net says the region art draws a road. This folder holds
everything needed to make those masks again. `scripts/build-roads-from-art.ts` and
`scripts/compare-roads.ts` read `masks/` by default; `--art` traces the art's
colour-contrast mask instead.

Every label is ours: the region art, our own tracer (`src/shared/planner/road-trace.ts`)
and our hand annotations (`annotations.json`). LogiWaze, which has no licence, is never an
input, a label or a filter here. It is only a local score afterwards, through
`scripts/compare-roads.ts` (ADR 0001).

## Files

- `export.ts`: writes the training inputs to `.data-cache/roadseg/data/`: the art, a
  strict tracer pass (few false roads), the default tracer and any weak road evidence.
- `train.py`: trains the U-Net and predicts masks. Positive labels are strict tracer lines
  and, from the second round on, lines where the previous round's model and the default
  tracer agree. Lines whose centre is bluish (canals, water) are negatives. Pixels near
  any road evidence are left unlabelled rather than called "not road".
- `annotations.json`: hand annotations in region-art pixels: lines that are not roads
  (Mooring County trenches), boxes of ground with no road in them, roads the model misses,
  and the regions where self-training labels are left out (Deadlands).
- `finalize.py`: the per-pixel minimum of several rounds' masks (a road needs every model
  to agree), with the boxes cleared and the hand-traced roads painted in, written to
  `masks/`.
- `masks/`: the result, derived from the region art (CC BY-NC 4.0, like `roads.bin`).

Models, inputs and intermediate masks stay in the gitignored `.data-cache/roadseg/`.

## Making the masks

Needs Python 3.12 and a GPU. `torch-directml` runs on AMD and Intel GPUs on Windows; on
an NVIDIA GPU install `torch` with CUDA instead, and `train.py` uses it. One round takes
about 40 minutes on an RX 9070 XT. Use `--batch 6` when the GPU has less free memory.

```powershell
py -3.12 -m venv .data-cache/roadseg/venv
.data-cache/roadseg/venv/Scripts/pip install -r scripts/roadseg/requirements.txt
npx tsx scripts/roadseg/export.ts
```

Then train rounds, each one learning from the agreement of the one before, and keep the
last three:

```powershell
$py = '.data-cache/roadseg/venv/Scripts/python'
& $py -u scripts/roadseg/train.py train --steps 5000 --model .data-cache/roadseg/model-r1.pt
& $py -u scripts/roadseg/train.py predict --model .data-cache/roadseg/model-r1.pt --out .data-cache/roadseg/masks-r1
& $py -u scripts/roadseg/train.py train --steps 5000 --prev masks-r1 --model .data-cache/roadseg/model-r2.pt
& $py -u scripts/roadseg/train.py predict --model .data-cache/roadseg/model-r2.pt --out .data-cache/roadseg/masks-r2
```

Rounds 3 and 4 repeat the last two lines with `--prev masks-r2`, then `--prev masks-r3`.
Finally:

```powershell
& $py scripts/roadseg/finalize.py masks-r2 masks-r3 masks-r4
npx tsx scripts/compare-roads.ts
npx tsx scripts/build-roads-from-art.ts
```

The committed masks came from hand-run rounds while this recipe was worked out (rounds 3
and 4 learned from the minimum of earlier rounds' masks rather than one round's), so a
fresh run follows the same steps but differs in detail.

`train.py` holds five regions out of training (Westgate, Reaching Trail, Heartlands,
Kalokai, Umbral Wildwood), so `compare-roads.ts --regions` shows a blind score for them.
GPU training is not bit-for-bit repeatable: a new run gives similar masks, not the same.

## Where it still misses

- A few real roads in the mottled north of Deadlands are missing: the tracer finds nothing
  there to learn from, so that region relies on its hand annotations.
- In the Endless Shore town, short bridges over a channel are not traced, so routes
  through town detour.

To fix a spot, add a line, box or road to `annotations.json` and run `finalize.py` again;
new negatives only reach the model after another round of training.
