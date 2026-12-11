/* Settings of the Try page. DATA_URL is the one place that points the page at its data;
   ?data=<url> overrides it for local testing (same origin, localhost or Hugging Face only). */
window.IXTLI_TRY_CONFIG = Object.freeze({
  // Root of the exported data: manifest.json, models/<task>/, slides/<task>/<slide>/.
  DATA_URL: 'https://huggingface.co/datasets/PREMIS-Lab/ixtli-demo/resolve/main/',

  // Colab notebook to train Ixtli yourself. Placeholder: empty until the notebook is public.
  COLAB_URL: '',
  // The paper. Empty while it is under review (the page then shows the venue as plain text).
  PAPER_URL: '',
  CODE_URL: 'https://github.com/PREMIS-Lab/ixtli',
  EXPERIMENTS_URL: 'https://github.com/PREMIS-Lab/ixtli-MIDL',
  LAB_URL: 'https://github.com/PREMIS-Lab',

  // onnxruntime-web, pinned: the WebGPU bundle, which falls back to WebAssembly (WASM).
  ORT_URL: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.js',
  ORT_WASM_PATHS: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'
});
