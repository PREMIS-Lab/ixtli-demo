# ixtli-demo

Interactive companion page for a MIDL 2027 submission on Ixtli, thumbnail-guided tile selection for whole-slide image classification.

**Live page:** https://premis-lab.github.io/ixtli-demo/

**Try it:** https://premis-lab.github.io/ixtli-demo/try/ runs Ixtli in your browser on twelve public test slides (see [Try page](#try-page)).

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

`docs/try/` is a one-click demo. A visitor picks one of twelve public test slides, four per task:

- TCGA-BRCA ER status.
- TCGA renal cell carcinoma subtype.
- CAMELYON17 lymph-node metastasis.

Ixtli then classifies the slide in the browser. The steps:

- **Score map.** The U-Net score map is precomputed. A button can also compute it in the browser.
- **Live steps.** The Gumbel top-k draw of k tiles and the attention-MIL head run live, on the drawn tiles' precomputed CONCH v1.5 features. The head is an ONNX model run with onnxruntime-web on WASM.
- **Own slide.** A visitor can also run a task's U-Net on a thumbnail of their own slide. Nothing is uploaded.

```
docs/try/index.html    the page
docs/try/config.js     DATA_URL (the one pointer to the data), onnxruntime-web URL
docs/try/try.js        the app: slides, draw, head, gallery, selector run, own image
docs/try/lib.js        pure helpers: float16, top-k, Gumbel draw, tile scores, colours
docs/try/stage.js      the slide view: thumbnail, heat map and tile boxes on a canvas
docs/try/engine.js     onnxruntime-web sessions, in a worker when the browser allows it
docs/try/try.css       styles on top of docs/demo/style.css (same fonts, colours, light and dark)
tools/serve_range.py   local server with HTTP Range and CORS, for the page and an export
tests/e2e/test_try.py  browser tests on an export
```

The data are not in this repository. `DATA_URL` points to the Hugging Face dataset that holds them, [premis-lab/ixtli-demo](https://huggingface.co/datasets/premis-lab/ixtli-demo). Data root layout:

| Path | Content |
| --- | --- |
| `manifest.json` | Tasks, class names, licences, and the slides of each task. |
| `models/<task>/unet.onnx` | The selector: a 1024 x 1024 RGB thumbnail in [0, 1] gives 336 x 336 scores. |
| `models/<task>/head.onnx` | The head: k x 768 features give class probabilities and attention logits. |
| `models/<task>/model.json` | Fold, temperature and AUROC. |
| `slides/<task>/<slide>/meta.json` | Size, tile size and the paper's probabilities. |
| `thumb.jpg`, `thumb_small.jpg` | Thumbnails. |
| `unet_input.png` | The exact U-Net input. |
| `scores.f16` | Score map, float16, row-major. |
| `coords.i32` | Tile corners at level 0, as (x, y). |
| `features.i8`, `features_scale.f32` | CONCH v1.5 features, int8 with one scale per tile. |
| `tiles.bin`, `tiles_offsets.u32` | Tile i is the 224 px JPEG in bytes [off[i], off[i+1]), read with Range requests. |

Run it locally on an export:

```bash
python tools/serve_range.py --data /path/to/export --port 8010
# then open http://127.0.0.1:8010/try/?data=/data/
```

The `?data=` option:

- `?data=<url>` replaces `DATA_URL` for that visit.
- Only the page's own origin, localhost and huggingface.co are accepted.
- The address bar keeps the choices, e.g. `#task=camelyon17&slide=patient_093_node_4&k=64&rule=topk`.

Bump the `?v=N` suffixes in `docs/try/index.html`, and `VERSION` in `try.js` (it loads `engine.js`), when the files change.

```bash
IXTLI_DEMO_DATA=/path/to/export pytest tests/e2e/test_try.py   # skips without the data
```

- `PW_CHROME=/usr/bin/google-chrome` runs the tests in an installed Chrome.
- The page loads onnxruntime-web from jsDelivr, so the tests need the network.
