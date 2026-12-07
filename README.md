# ixtli-demo

Interactive companion page for a MIDL 2027 submission on Ixtli, thumbnail-guided tile selection for whole-slide image classification.

**Live page:** https://premis-lab.github.io/ixtli-demo/

The page is one panel on TCGA-BRCA ER:

- **Race.** Replays, in real time, the median time per slide that the paper measured for Ixtli and the other methods, on one A100 GPU and on three CPU cores (the CPU race is sped up 600x). Each method also shows the megabytes it reads per slide and its test AUROC.
- **Inside Ixtli, one slide.** Above the race, Ixtli (k = 256) runs on a real TCGA-BRCA test slide through the same seconds: the thumbnail and its U-Net score map, the draw of 256 tiles, the tiles being read and encoded (with each tile's CONCH v1.5 feature as a colour map), attention pooling and the prediction.

Nothing runs in the browser: every number and image is precomputed. The page is plain HTML, CSS and JavaScript with no dependencies and no requests to other sites.

## Layout

```
docs/index.html             the page (GitHub Pages serves docs/ from main)
docs/demo/app.js            all behaviour
docs/demo/style.css         light and dark themes
docs/demo/data/timings.js   times, megabytes and AUROC from the paper (Table 1, Table 2, Fig. 4, Fig. E.1)
docs/demo/data/pipeline.js  the slide of the top panel: drawn tiles, attention, features, probabilities
docs/demo/ixtli/            its thumbnail, score map and eight 20x tiles
tools/export_pipeline.py    how pipeline.js and the images were exported from the trained model
tools/serve.py              local server with a sandbox CSP
tools/validate_data.py      checks the data files and image sizes
tests/e2e/                  browser tests (Playwright)
```

The data files are plain JSON behind a `window.X =` prefix, loaded as classic scripts, so the page also works in a sandboxed origin where `fetch` of its own files is blocked.

URL options: `#device=cpu` starts on the CPU race, `#end` shows the end of the race, `#t=4.2` stops the race at 4.2 s.

## Run it locally

```bash
python tools/serve.py            # http://127.0.0.1:8000/
```

## Tests

```bash
pip install pytest playwright pillow && playwright install chromium
python tools/validate_data.py
pytest tests/e2e                 # PW_CHANNEL=chrome uses an installed Google Chrome instead
```
