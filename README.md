# ixtli-demo

Interactive companion page for a MIDL 2027 submission on Ixtli, thumbnail-guided tile selection for whole-slide image classification.

**Live page:** https://premis-lab.github.io/ixtli-demo/

**Try it:** https://huggingface.co/spaces/dpulido/ixtli runs Ixtli (selector, H-optimus-0 and classifier) on twelve public test slides or on an uploaded slide.

The page is one panel on TCGA-BRCA ER:

- **Race.** Replays the median time per slide that the paper measured for each method, on one A100 GPU (real time) or on three CPU cores (600x faster), with the megabytes each method reads per slide and its test AUROC. The clock follows Ixtli and stops when it has classified the slide; the other methods keep running, each with its own counter, until their own time.
- **Ixtli on one slide.** Above the race, Ixtli runs on a real TCGA-BRCA test slide through the same seconds: the thumbnail and its U-Net score map, the draw of 256 tiles, the 256 tiles read and encoded in 4 batches of 64 as in the benchmark (tile mosaic and CONCH v1.5 feature matrix), attention pooling and the prediction. Pointing at a tile shows it with its 768-value feature.

On this page nothing runs in the browser: every number and image is precomputed. The page is plain HTML, CSS and JavaScript with no dependencies and no requests to other sites.

## Layout

```
docs/index.html             the page (GitHub Pages serves docs/ from main)
docs/demo/app.js            all behaviour
docs/demo/style.css         light and dark themes
docs/demo/data/timings.js   times, megabytes and AUROC from the paper (Table 1, Fig. 4, Fig. E.1)
docs/demo/data/pipeline.js  the slide of the top panel: drawn tiles, attention, int8 features, probabilities
docs/demo/ixtli/            its thumbnail, score map and the 256 tiles at 20x (one sprite per batch)
tools/export_pipeline.py    how pipeline.js and the images were exported from the trained model
tools/serve.py              local server with a sandbox CSP
tools/validate_data.py      checks the data files and image sizes
tests/e2e/                  browser tests (Playwright)
```

GitHub Pages lets browsers cache files for 10 minutes, so `index.html` loads the CSS and scripts with a `?v=N` suffix: bump N whenever they change, or visitors who opened the page earlier keep the old ones.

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

## Try page

`docs/try/` redirects to the Hugging Face Space [dpulido/ixtli](https://huggingface.co/spaces/dpulido/ixtli), whose code is in the Space itself; its slides and models are in the dataset [premis-lab/ixtli-space](https://huggingface.co/datasets/premis-lab/ixtli-space).
