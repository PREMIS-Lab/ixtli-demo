"""Export the data of the top panel: Ixtli on one public TCGA-BRCA ER test slide.

Run from the paper/figures directory of the ixtli checkout, with its .venv:
    ../../.venv/bin/python - OUT_DIR < /path/to/ixtli-demo/tools/export_pipeline.py

Then copy OUT_DIR/pipeline.js to docs/demo/data/ and the images (thumbnail, score map and one
sprite of 64 tiles per batch) to docs/demo/ixtli/. The
score map PNG is quantized to 256 colours to stay below 300 KB:
    Image.open('scores.png').quantize(256, method=Image.Quantize.FASTOCTREE).save(..., optimize=True)
"""
import base64
import json
import os
import sys

import h5py
import numpy as np
import torch
from PIL import Image

import style
from ixtli import config
from ixtli.data.slides import FeatureStore, ThumbnailCache, read_coords, thumbnail_tensor, tile_cells
from ixtli.evaluate.degradation import read_run
from ixtli.evaluate.strategies import choose
from ixtli.models.heads import build_ixtli_head
from ixtli.models.mil import load_state
from ixtli.models.unet import build_unet
from make_qualitative import COHORT_FILES, read_tiles, probabilities

COHORT, RUN, FOLD, K, GRID, THUMB, SEED = 'tcga_brca_er', 'ixtli_temp05_seed32', 0, 256, 336, 1024, 32
SLIDE = 'TCGA-D8-A145-01Z-00-DX1.34D4EC27-7FD7-4BE2-95A4-CA521CB5590E'   # the teaser slide
DISPLAY, CELL, BATCH = 720, 128, 64           # thumbnail width, tile size in the sprites, tiles per batch
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

path = os.path.join(style.ROOT, COHORT, RUN)
settings = read_run(path)
T = float(settings.get('sample_temperature', 1.0))
cohort = config.load_cohort(COHORT_FILES[COHORT])
unet = build_unet(settings['unet_arch'], out_size=GRID, pretrained=False)
unet.load_state_dict(torch.load(os.path.join(path, 'checkpoints', f'unet_fold_{FOLD}.pt'), map_location='cpu', weights_only=True))
unet.eval()
head = load_state(build_ixtli_head(cohort.feature_dim, cohort.n_classes, settings),
                  os.path.join(path, 'checkpoints', f'head_fold_{FOLD}.pt')).eval()

table = probabilities(COHORT).set_index('slide_id')
assert SLIDE in table.index, 'slide not in the fold-0 test split'
label = int(table.loc[SLIDE, 'label'])

thumb, level0 = ThumbnailCache(cohort, config.cache_dir(style.ROOT, cohort), THUMB).get(SLIDE)
thumb = np.asarray(thumb)
coords, _ = read_coords(cohort, SLIDE)
with h5py.File(cohort.coords_path(SLIDE), 'r') as f:
    size0 = int(f['coords'].attrs['patch_size_level0'])
gx, gy = tile_cells(coords, level0, GRID)
with torch.no_grad():
    smap = unet(thumbnail_tensor(thumb, 'cpu'))[0, 0].numpy()
scores = smap[gy, gx].astype(np.float64)
drawn = choose('selector_sample', K, len(coords), np.random.default_rng(SEED), scores, coords, T)
# The order in which the timing benchmark reads and encodes the tiles: their order in the
# coordinate file, in batches of 64 (scripts/cost_time.py, Bench.encode).
drawn = np.sort(drawn)
score_rank = np.empty(K, dtype=int)
score_rank[np.argsort(-scores[drawn], kind='stable')] = np.arange(1, K + 1)

x = FeatureStore(cohort).tensor(cohort.feature_path(SLIDE), 'cpu')[torch.as_tensor(drawn)]
with torch.no_grad():
    a, h = head.attend(x)
    logits = head.pool(a, h)
    prob = torch.softmax(logits, 1)[0].numpy()
    alpha = torch.softmax(a - a.max(), 0).numpy()
    pooled = (torch.as_tensor(alpha).unsqueeze(0) @ h)[0].numpy()

# images, at the slide's aspect ratio (the selector sees the thumbnail stretched to a square)
w0, h0 = level0
if w0 >= h0:
    dw, dh = DISPLAY, round(DISPLAY * h0 / w0)
else:
    dw, dh = round(DISPLAY * w0 / h0), DISPLAY
Image.fromarray(thumb[..., :3]).resize((dw, dh), Image.Resampling.LANCZOS).save(os.path.join(OUT, 'thumbnail.jpg'), quality=85)
rgba = style.heatmap(scores, gx, gy, GRID, dense=smap.astype(np.float64), span=style.tile_span(size0, level0, GRID))
rgba = (np.clip(np.asarray(rgba), 0, 1) * 255).astype(np.uint8) if np.asarray(rgba).dtype != np.uint8 else np.asarray(rgba)
Image.fromarray(rgba, 'RGBA').resize((dw, dh), Image.Resampling.BILINEAR).save(os.path.join(OUT, 'scores.png'), optimize=True)
# every drawn tile at 20x, in one 8 x 8 sprite of CELL px tiles per batch of 64
tiles = read_tiles(cohort, SLIDE, coords[drawn], size0)
sprites = []
for b in range(0, K, BATCH):
    sheet = Image.new('RGB', (8 * CELL, 8 * CELL), 'white')
    for j, t in enumerate(tiles[b:b + BATCH]):
        sheet.paste(Image.fromarray(t).resize((CELL, CELL), Image.Resampling.LANCZOS), ((j % 8) * CELL, (j // 8) * CELL))
    name = f'tiles_{b // BATCH + 1}.jpg'
    sheet.save(os.path.join(OUT, name), quality=80)
    sprites.append(f'demo/ixtli/{name}')

# CONCH v1.5 features as int8, value = byte * scale
fx = x.numpy()
scale = float(np.abs(fx).max()) / 127
q = np.clip(np.round(fx / scale), -127, 127).astype(np.int8)


def box(i):
    x0, y0 = coords[i]
    return [round(float(x0) / w0, 5), round(float(y0) / h0, 5), round(float(x0 + size0) / w0, 5), round(float(y0 + size0) / h0, 5)]


record = {
    'slide_id': SLIDE.split('.')[0],
    'dataset': 'TCGA-BRCA ER',
    'source': 'TCGA, GDC open access',
    'classes': [c.replace('-', '\u2212') if c.endswith('-') else c for c in cohort.classes],
    'label': label,
    'n_tiles': int(len(coords)),
    'k': K,
    'batch': BATCH,
    'run': {'fold': FOLD, 'split': 'test', 'seed': SEED, 'temperature': T},
    'thumbnail': {'src': 'demo/ixtli/thumbnail.jpg', 'width': dw, 'height': dh},
    'score_map': 'demo/ixtli/scores.png',
    'tiles': {'sprites': sprites, 'columns': 8, 'cell': CELL, 'px_20x': 256},
    'boxes': [box(i) for i in drawn],
    'score_rank': score_rank.tolist(),
    'attention': [round(float(v), 5) for v in alpha],
    'features': {'dim': int(fx.shape[1]), 'scale': round(scale, 6),
                 'int8_base64': base64.b64encode(q.tobytes()).decode('ascii')},
    'probabilities': [round(float(v), 4) for v in prob],
    'p_true_in_evaluation': round(float(table.loc[SLIDE, 'p_ixtli']), 4),
    'slide_vector': [round(float(v), 3) for v in pooled],
}
with open(os.path.join(OUT, 'pipeline.js'), 'w') as f:
    f.write('window.IXTLI_DEMO_PIPELINE = ' + json.dumps(record) + ';\n')
print(json.dumps({k: record[k] for k in ('slide_id', 'classes', 'label', 'n_tiles', 'probabilities', 'p_true_in_evaluation')}))
print('feature dim', x.shape[1], 'hidden', len(pooled), 'size0', size0, 'level0', level0, 'display', dw, dh, 'T', T)
