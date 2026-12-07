# ixtli-demo

Interactive companion page for a MIDL 2027 submission on Ixtli, thumbnail-guided tile selection for whole-slide image classification.

**Live page:** https://premis-lab.github.io/ixtli-demo/

The page has three parts:

- **Race.** Replays, in real time, the median time per slide that the paper measured for Ixtli and the other methods, on one A100 GPU and on three CPU cores (the CPU race is sped up 600x).
- **All methods at a glance.** The same times on a log scale with each method's test AUROC, plus a table of every number and its source.
- **Which tiles does Ixtli read?** Public test slides (TCGA, CAMELYON17) with the thumbnail, the score map, the tiles drawn at 256 and 4 tiles, and the prediction.

Nothing runs in the browser: every number and image is precomputed. The page is plain HTML, CSS and JavaScript with no dependencies and no requests to other sites.

## Layout

```
docs/index.html            the page (GitHub Pages serves docs/ from main)
docs/demo/app.js           all behaviour
docs/demo/style.css        light and dark themes
docs/demo/data/timings.js  times and AUROC from the paper (Table 1, Fig. 4, Fig. E.1)
docs/demo/data/slides.js   example slides; empty until we export them
docs/demo/slides/<key>/    images of each example slide
tools/serve.py             local server with the sandbox CSP of anonymous.4open.science
tools/validate_data.py     checks the data files and image sizes
tests/e2e/                 browser tests (Playwright)
```

The data files are plain JSON behind a `window.X =` prefix, loaded as classic scripts, because the page must also work in a sandboxed origin where `fetch` of its own files is blocked.

## Run it locally

```bash
python tools/serve.py            # http://127.0.0.1:8000/
python tools/serve.py --fixture  # with a synthetic example slide
```

## Tests

```bash
pip install pytest playwright pillow && playwright install chromium
python tests/fixtures/make_fixture.py
python tools/validate_data.py
pytest tests/e2e
```

## Adding example slides

Append one record per slide to `docs/demo/data/slides.js` and put its images in `docs/demo/slides/<key>/`, then run `python tools/validate_data.py`. A record:

```json
{
  "key": "brca_01",
  "dataset": "TCGA-BRCA ER",
  "slide_id": "TCGA-XX-XXXX-01Z-00-DX1",
  "source": "TCGA, GDC open access",
  "task": "ER status",
  "classes": ["ER-negative", "ER-positive"],
  "label": 1,
  "n_tiles": 14784,
  "thumbnail": {"src": "demo/slides/brca_01/thumbnail.jpg", "width": 1024, "height": 742},
  "score_map": "demo/slides/brca_01/scores.png",
  "budgets": {
    "256": {"probabilities": [0.08, 0.92], "boxes": [[0.41, 0.22, 0.43, 0.25]]},
    "4": {"probabilities": [0.21, 0.79], "boxes": [[0.41, 0.22, 0.43, 0.25]]}
  },
  "crops": [{"src": "demo/slides/brca_01/tile_01.jpg", "box": [0.41, 0.22, 0.43, 0.25], "rank": 1}],
  "run": {"fold": 0, "split": "test", "seed": 0, "temperature": 0.5},
  "timings": {"gpu": {"ixtli256": {"total": 8.1}, "full": {"total": 190.2}}}
}
```

- `boxes` are `[x0, y0, x1, y1]` as fractions of the thumbnail, one per drawn tile (256 boxes for `"256"`).
- `score_map` is a transparent PNG the size of the thumbnail, drawn over it.
- `crops` (optional) are the 20x tiles a reader can open; each `box` must equal one of the drawn boxes.
- `timings` (optional) are the times measured on this slide, keyed by the method keys of `timings.js`; the race can replay them.
- Images: JPEG or PNG, below 300 KB each, without EXIF.
