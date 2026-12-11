/* Ixtli in the browser. For the chosen slide the page runs the task's U-Net on the thumbnail,
   draws k tiles from the scores (Gumbel top-k at T = 0.5, the rule of the paper) and runs the
   attention head on the precomputed CONCH v1.5 features of those tiles. Both models run with
   onnxruntime-web, in a worker when the browser allows it. */
(function () {
  'use strict';

  var C = window.IXTLI_TRY_CONFIG, L = window.IxtliLib;
  var GRID = L.GRID, DIM = 768, SIDE = 1024, T = 0.5, K_CHOICES = [4, 16, 64, 256], SHOW = 16;
  var VERSION = '?v=2';
  var DATA = L.resolveDataUrl(C.DATA_URL, location).url;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function msg(err) { return (err && err.message) || String(err); }

  // ---- data ------------------------------------------------------------------------------------

  async function fetchBytes(path, onProgress) {
    var res = await fetch(DATA + path);
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + path);
    if (!onProgress || !res.body || !res.body.getReader) return res.arrayBuffer();
    var total = Number(res.headers.get('Content-Length')) || 0, reader = res.body.getReader();
    var buf = new Uint8Array(total || 1 << 20), got = 0;
    for (;;) {
      var step = await reader.read();
      if (step.done) break;
      if (got + step.value.length > buf.length) {
        var bigger = new Uint8Array(Math.max(2 * buf.length, got + step.value.length));
        bigger.set(buf.subarray(0, got));
        buf = bigger;
      }
      buf.set(step.value, got);
      got += step.value.length;
      onProgress(got, total);
    }
    return got === buf.length ? buf.buffer : buf.slice(0, got).buffer;
  }

  async function fetchJson(path) {
    var res = await fetch(DATA + path);
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + path);
    return res.json();
  }

  async function fetchRange(path, start, end) {
    var res = await fetch(DATA + path, { headers: { Range: 'bytes=' + start + '-' + (end - 1) } });
    if (res.status !== 206 && res.status !== 200) throw new Error('HTTP ' + res.status + ' for ' + path);
    var buf = await res.arrayBuffer();
    return res.status === 200 ? buf.slice(start, end) : buf;
  }

  // ---- onnxruntime-web -------------------------------------------------------------------------

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // One engine for both models: a worker running engine.js, or engine.js in the page when a
  // worker cannot start.
  var engine = (function () {
    var worker = null, page = null, calls = new Map(), next = 1, boot = null;
    var cfg = { ortUrl: C.ORT_URL, wasmPaths: C.ORT_WASM_PATHS };

    function rpc(op, args) {
      return new Promise(function (resolve, reject) {
        var id = next++;
        calls.set(id, { resolve: resolve, reject: reject });
        worker.postMessage({ id: id, op: op, args: args });
      });
    }

    async function usePage() {
      if (worker) worker.terminate();
      worker = null;
      if (typeof window.ort === 'undefined') await loadScript(C.ORT_URL);
      if (!window.IxtliEngine) await loadScript('engine.js' + VERSION);
      page = window.IxtliEngine;
      await page.init(cfg);
    }

    async function start() {
      if (typeof Worker === 'function') {
        try {
          worker = new Worker('engine.js' + VERSION);
          worker.onmessage = function (ev) {
            var m = ev.data, c = calls.get(m.id);
            if (!c) return;
            calls.delete(m.id);
            if (m.ok) c.resolve(m.result); else c.reject(new Error(m.error));
          };
          worker.onerror = function (ev) {
            ev.preventDefault();
            calls.forEach(function (c) { c.reject(new Error('the model worker stopped')); });
            calls.clear();
          };
          await rpc('init', [cfg]);
          return;
        } catch (err) { /* fall back to the page */ }
      }
      await usePage();
    }

    function ready() { return boot || (boot = start()); }

    return {
      create: async function (key, bytes, eps) {
        await ready();
        if (!worker) return page.create(key, bytes, eps);
        try {
          return await rpc('create', [key, bytes, eps]);
        } catch (err) {
          await usePage();                     // onnxruntime did not start in the worker
          return page.create(key, bytes, eps);
        }
      },
      run: async function (key, feeds) {
        await ready();
        return worker ? rpc('run', [key, feeds]) : page.run(key, feeds);
      },
      release: async function (key) {
        await ready();
        return worker ? rpc('release', [key]) : page.release(key);
      }
    };
  })();

  // Models of a task, created once; only the U-Net of the current task is kept.
  var models = {};

  function headOf(task) {
    var m = models[task] = models[task] || {};
    if (!m.head) {
      m.head = fetchBytes('models/' + task + '/head.onnx')
        .then(function (b) { return engine.create('head:' + task, b, ['wasm']); });
      m.head.catch(function () { m.head = null; });
    }
    return m.head;
  }

  function unetOf(task, onProgress) {
    var m = models[task] = models[task] || {};
    Object.keys(models).forEach(function (t) {
      if (t !== task && models[t].unet) { models[t].unet = null; engine.release('unet:' + t).catch(function () {}); }
    });
    if (!m.unet) {
      m.unet = fetchBytes('models/' + task + '/unet.onnx', onProgress)
        .then(function (b) { return engine.create('unet:' + task, b, ['webgpu', 'wasm']); });
      m.unet.catch(function () { m.unet = null; });
    }
    return m.unet;
  }

  // ---- slides ----------------------------------------------------------------------------------

  var manifest = null, cache = new Map();
  var state = { task: null, slide: null, k: 256, seq: 0, result: null, urls: [] };

  async function loadSlide(task, id) {
    var key = task + '/' + id;
    if (cache.has(key)) return cache.get(key);
    var base = 'slides/' + key + '/';
    var p = (async function () {
      var got = await Promise.all([
        fetchJson(base + 'meta.json'), fetchBytes(base + 'coords.i32'), fetchBytes(base + 'features.i8'),
        fetchBytes(base + 'features_scale.f32'), fetchBytes(base + 'tiles_offsets.u32'),
        fetchBytes(base + 'unet_input.png')
      ]);
      var meta = got[0], coords = new Int32Array(got[1]);
      return {
        task: task, id: id, base: base, meta: meta, n: meta.n_tiles, coords: coords,
        cells: L.tileCells(coords, meta.level0), mask: L.tissueCells(coords, meta.level0, meta.tile_size_level0),
        q: new Int8Array(got[2]), scale: new Float32Array(got[3]), offsets: new Uint32Array(got[4]),
        input: await pngTensor(got[5]), map: null
      };
    })();
    cache.set(key, p);
    p.catch(function () { cache.delete(key); });
    return p;
  }

  // The 1024 x 1024 selector input as a [1, 3, 1024, 1024] tensor of RGB values in [0, 1].
  async function pngTensor(buf) {
    var blob = new Blob([buf], { type: 'image/png' }), bmp;
    try {
      bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    } catch (e) {
      bmp = await createImageBitmap(blob);
    }
    var c = document.createElement('canvas');
    c.width = c.height = SIDE;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, SIDE, SIDE);
    if (bmp.close) bmp.close();
    var px = ctx.getImageData(0, 0, SIDE, SIDE).data, n = SIDE * SIDE, out = new Float32Array(3 * n);
    for (var i = 0; i < n; i++) {
      out[i] = px[4 * i] / 255;
      out[n + i] = px[4 * i + 1] / 255;
      out[2 * n + i] = px[4 * i + 2] / 255;
    }
    return out;
  }

  // ---- running ---------------------------------------------------------------------------------

  function status(text, frac) {
    $('status').textContent = text || '';
    var bar = $('bar');
    bar.hidden = frac == null;
    if (frac != null) bar.firstChild.style.width = (100 * Math.max(0, Math.min(1, frac))).toFixed(1) + '%';
  }

  function taskOf(id) { return manifest.tasks.filter(function (t) { return t.task === id; })[0]; }

  async function select(task, slideId) {
    var seq = ++state.seq, t = taskOf(task), s = t.slides.filter(function (x) { return x.short_id === slideId; })[0];
    state.task = task; state.slide = slideId; state.result = null;
    markTasks(); renderCards();
    $('again').disabled = true;
    $('result').textContent = ''; $('timing').textContent = ''; clearTiles();
    stage.setHeat(null); stage.setBoxes([]);
    stage.setImage(DATA + 'slides/' + task + '/' + slideId + '/thumb.jpg', s.small[0], s.small[1], L.slideName(slideId));
    try {
      status('Loading the slide…');
      var unetP = unetOf(task, function (got, total) {
        if (seq === state.seq) status('Downloading the U-Net (once per task): ' + L.fmtBytes(got) + (total ? ' of ' + L.fmtBytes(total) : ''), total ? got / total : null);
      });
      var e = await loadSlide(task, slideId);
      var unet = await unetP;
      await headOf(task);
      if (seq !== state.seq) return;
      if (!e.map) {
        status('Running the U-Net on the thumbnail (' + (unet.ep === 'webgpu' ? 'GPU, WebGPU' : 'CPU, WebAssembly') + ')…');
        var feeds = { thumbnail: { data: e.input.slice(), dims: [1, 3, SIDE, SIDE] } }, r;
        try {
          r = await engine.run('unet:' + task, feeds);
        } catch (err) {
          if (unet.ep !== 'webgpu') throw err;
          // WebGPU failed on this computer: run the U-Net on the CPU instead.
          await engine.release('unet:' + task).catch(function () {});
          var bytes = await fetchBytes('models/' + task + '/unet.onnx');
          unet = await engine.create('unet:' + task, bytes, ['wasm']);
          models[task].unet = Promise.resolve(unet);
          status('Running the U-Net on the thumbnail (CPU, WebAssembly)…');
          r = await engine.run('unet:' + task, feeds);
        }
        e.map = r.outputs.scores.data; e.unetMs = r.ms; e.ep = r.ep;
      }
      if (seq !== state.seq) return;
      var lohi = L.range(e.map, e.mask, 0.02, 0.98);
      stage.setHeat(L.heatPixels(e.map, e.mask, lohi[0], lohi[1]));
      await classify(seq);
    } catch (err) {
      if (seq === state.seq) status('Something went wrong: ' + msg(err));
    }
  }

  async function classify(seq) {
    var e = await loadSlide(state.task, state.slide), k = Math.min(state.k, e.n);
    status('Classifying from ' + k + ' tiles…');
    var tiles = L.drawTiles(L.tileScores(e.map, e.cells), k, 'sample', T, L.gumbel(e.n));
    var r = await engine.run('head:' + state.task, { features: { data: L.dequantize(e.q, e.scale, tiles, DIM), dims: [k, DIM] } });
    if (seq !== state.seq) return;
    var probs = Array.from(r.outputs.probabilities.data), w = Array.from(L.softmax(r.outputs.attention.data));
    state.result = { task: state.task, slide: state.slide, k: k, probs: probs, weights: w, tiles: Array.from(tiles),
      unetMs: e.unetMs, headMs: r.ms, ep: e.ep, seq: seq };
    status('');
    renderResult(e, state.result);
    $('again').disabled = false;
  }

  function redraw() {
    if (!state.slide) return;
    var seq = ++state.seq;
    $('again').disabled = true;
    classify(seq).catch(function (err) { if (seq === state.seq) status('Something went wrong: ' + msg(err)); });
  }

  // ---- rendering -------------------------------------------------------------------------------

  var stage = window.IxtliStage.make($('stage'));

  function segmented(root, items, current, onPick) {
    root.textContent = '';
    items.forEach(function (it) {
      var b = el('button', null, it.label);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(it.value === current));
      b.addEventListener('click', function () { onPick(it.value); });
      root.appendChild(b);
    });
  }

  function markTasks() {
    segmented($('tasks'), manifest.tasks.map(function (t) { return { value: t.task, label: t.title.split(':')[0] }; }),
      state.task, function (task) { if (task !== state.task) select(task, taskOf(task).slides[0].short_id); });
  }

  function renderCards() {
    var root = $('slides'), t = taskOf(state.task);
    root.textContent = '';
    t.slides.forEach(function (s) {
      var b = el('button', 'card');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(s.short_id === state.slide));
      var img = el('img');
      img.src = DATA + 'slides/' + state.task + '/' + s.short_id + '/thumb_small.jpg';
      img.alt = '';
      img.loading = 'lazy';
      var txt = el('span', 'card-text');
      txt.appendChild(el('b', null, L.slideName(s.short_id)));
      txt.appendChild(el('span', 'meta', t.class_labels[s.label] + ' · ' + L.fmtInt(s.n_tiles) + ' tiles'));
      b.appendChild(img); b.appendChild(txt);
      b.addEventListener('click', function () { if (s.short_id !== state.slide) select(state.task, s.short_id); });
      root.appendChild(b);
    });
  }

  function renderKs() {
    segmented($('ks'), K_CHOICES.map(function (k) { return { value: k, label: String(k) }; }), state.k,
      function (k) { state.k = k; renderKs(); redraw(); });
  }

  function renderResult(e, r) {
    var t = taskOf(r.task), best = L.argmax(r.probs), root = $('result');
    root.textContent = '';
    var head = el('p', 'verdict');
    head.appendChild(el('b', null, t.class_labels[best] + ' ' + L.fmtProb(r.probs[best])));
    head.appendChild(el('span', 'meta', ' True label: ' + t.class_labels[e.meta.label]));
    root.appendChild(head);
    t.class_labels.forEach(function (name, c) {
      var row = el('div', 'prob');
      row.appendChild(el('span', null, name));
      var bar = el('span', 'pbar'), fill = el('i');
      fill.style.width = (100 * r.probs[c]).toFixed(1) + '%';
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('span', 'num', L.fmtProb(r.probs[c])));
      root.appendChild(row);
    });
    $('timing').textContent = 'Read ' + r.k + ' of ' + L.fmtInt(e.n) + ' tiles (' + L.fmtShare(r.k, e.n) + '). U-Net: ' +
      L.fmtMs(r.unetMs) + ' on ' + (r.ep === 'webgpu' ? 'the GPU' : 'the CPU') + '. Attention head: ' + L.fmtMs(r.headMs) + '.';

    var w0 = e.meta.level0[0], h0 = e.meta.level0[1], s0 = e.meta.tile_size_level0, wmax = Math.max.apply(null, r.weights);
    stage.setBoxes(r.tiles.map(function (i, j) {
      var x = e.coords[2 * i], y = e.coords[2 * i + 1];
      return { tile: i, v: r.weights[j] / wmax, x0: x / w0, y0: y / h0, x1: (x + s0) / w0, y1: (y + s0) / h0 };
    }));
    renderTiles(e, r);
  }

  function clearTiles() {
    state.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    state.urls = [];
    $('tiles').textContent = '';
  }

  function renderTiles(e, r) {
    clearTiles();
    var order = r.tiles.map(function (i, j) { return j; }).sort(function (a, b) { return r.weights[b] - r.weights[a]; }).slice(0, SHOW);
    var items = order.map(function (j) {
      var i = r.tiles[j], li = el('li'), img = el('img');
      img.alt = 'Tile ' + (i + 1) + ', attention ' + L.fmtProb(r.weights[j]);
      li.appendChild(img);
      li.appendChild(el('span', 'meta', L.fmtProb(r.weights[j])));
      $('tiles').appendChild(li);
      return { start: e.offsets[i], end: e.offsets[i + 1], img: img };
    });
    var seq = r.seq;
    L.mergeRanges(items, 64 * 1024, 512 * 1024).forEach(function (g) {
      fetchRange(e.base + 'tiles.bin', g.start, g.end).then(function (buf) {
        if (seq !== state.seq) return;
        g.items.forEach(function (it) {
          var url = URL.createObjectURL(new Blob([buf.slice(it.start - g.start, it.end - g.start)], { type: 'image/jpeg' }));
          state.urls.push(url);
          it.img.src = url;
        });
      }).catch(function () {});
    });
  }

  // ---- start -----------------------------------------------------------------------------------

  $('again').addEventListener('click', redraw);
  window.IxtliTry = { result: function () { return state.result; } };

  fetchJson('manifest.json').then(function (m) {
    manifest = m;
    renderKs();
    var t = m.tasks[0];
    select(t.task, t.slides[0].short_id);
  }).catch(function (err) { status('Could not load the slides: ' + msg(err)); });
})();
