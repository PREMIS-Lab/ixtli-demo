"""Write a synthetic slide record and its images for the tests (never shipped with the page).

    python tests/fixtures/make_fixture.py
"""
import json
import os
import random

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    rng = random.Random(0)
    w, h = 1024, 704
    thumb = Image.new('RGB', (w, h), (244, 240, 244))
    d = ImageDraw.Draw(thumb)
    for _ in range(40):
        x, y, r = rng.randint(200, 820), rng.randint(150, 560), rng.randint(40, 110)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(rng.randint(190, 225), rng.randint(120, 160), rng.randint(180, 210)))
    thumb = thumb.filter(ImageFilter.GaussianBlur(6))
    os.makedirs(os.path.join(HERE, 'synthetic'), exist_ok=True)
    thumb.save(os.path.join(HERE, 'synthetic', 'thumbnail.jpg'), quality=85)

    heat = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(heat)
    hd.ellipse([520, 240, 760, 470], fill=(244, 114, 48, 150))
    heat.filter(ImageFilter.GaussianBlur(30)).save(os.path.join(HERE, 'synthetic', 'scores.png'))

    tile = 16 / w
    boxes = []
    for _ in range(256):
        x0, y0 = rng.uniform(0.45, 0.75), rng.uniform(0.3, 0.68)
        boxes.append([round(x0, 4), round(y0, 4), round(x0 + tile, 4), round(y0 + tile * w / h, 4)])
    crops = []
    for i in range(3):
        img = Image.new('RGB', (256, 256), (230, 180, 210))
        ImageDraw.Draw(img).ellipse([60, 60, 200, 200], fill=(120, 60, 150))
        name = f'tile_{i + 1:02d}.jpg'
        img.save(os.path.join(HERE, 'synthetic', name), quality=80)
        crops.append({'src': 'demo/fixture/synthetic/' + name, 'box': boxes[i], 'rank': i + 1})

    record = {
        'key': 'synthetic_01',
        'dataset': 'Synthetic',
        'slide_id': 'SYNTHETIC-0001',
        'source': 'Synthetic test fixture',
        'task': 'Two-class test task',
        'classes': ['Negative', 'Positive'],
        'label': 1,
        'n_tiles': 12000,
        'thumbnail': {'src': 'demo/fixture/synthetic/thumbnail.jpg', 'width': w, 'height': h},
        'score_map': 'demo/fixture/synthetic/scores.png',
        'budgets': {
            '256': {'probabilities': [0.1, 0.9], 'boxes': boxes},
            '4': {'probabilities': [0.7, 0.3], 'boxes': boxes[:4]},
        },
        'crops': crops,
        'run': {'fold': 0, 'split': 'test', 'seed': 0, 'temperature': 0.5},
        'timings': {'gpu': {'ixtli256': {'total': 7.9}, 'full': {'total': 190.0}}},
    }
    with open(os.path.join(HERE, 'slides.js'), 'w') as f:
        f.write('window.IXTLI_DEMO_SLIDES = ' + json.dumps([record], indent=1) + ';\n')


if __name__ == '__main__':
    main()
