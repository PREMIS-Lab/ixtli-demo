/* The Try page: pick a slide and Ixtli runs on it in your browser. The score map comes
   precomputed (or from the U-Net, run here on request); the tile draw and the attention head run
   live. Pure helpers are in lib.js, the slide view in stage.js, onnxruntime-web in engine.js. */
(function () {
  'use strict';

  var C = window.IXTLI_TRY_CONFIG, L = window.IxtliLib;
  var GRID = L.GRID, DIM = 768, SIDE = 1024;
  var K_CHOICES = [4, 16, 64, 256], K_DEFAULT = 256, OWN_K_DEFAULT = 64;
  var RULES = [{ value: 'sample', label: 'Sample, T = 0.5' }, { value: 'topk', label: 'Top-k' }];
  var GALLERY_FIRST = 24, SLIDE_CACHE = 4, UNET_KEEP = 2, MAX_REQUESTS = 6, PENDING_MS = 200;
  var MERGE_GAP = 32 * 1024, MERGE_SPAN = 384 * 1024, OWN_MAX_BYTES = 300e6, OWN_GAP = 4;
  var VERSION = '?v=1';
  var SEP = '\u00a0\u00b7 '; // " · " that never starts a line
  var DATA = L.resolveDataUrl(C.DATA_URL, location);
  var ORT_VERSION = (/onnxruntime-web@([\w.-]+)/.exec(C.ORT_URL) || [])[1] || '';

  // ---- small helpers ------------------------------------------------------------------------

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function noop() {}
  function isAbort(err) { return !!err && err.name === 'AbortError'; }
  function message(err) { return (err && err.message) || String(err); }
  function taskShort(t) { return t.title.split(':')[0].trim(); }
  function taskWhat(t) {
    var s = t.title.split(':').slice(1).join(':').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function backendName(ep, threads) {
    if (ep === 'webgpu') return 'WebGPU (graphics card)';
    return 'WASM (processor, ' + (threads > 1 ? threads + ' threads' : '1 thread') + ')';
  }
  function setBar(bar, frac) {
    if (frac == null || !isFinite(frac)) bar.removeAttribute('value');
    else bar.value = Math.max(0, Math.min(1, frac));
  }
  function progress(prefix, text, frac) {
    var box = $(prefix);
    box.hidden = text == null;
    if (text == null) return;
    $(prefix + '-text').textContent = text;
    setBar($(prefix + '-bar'), frac);
  }
  // A note with an optional "Try again" button; an empty text hides it.
  function note(id, text, retry) {
    var p = $(id);
    p.textContent = text || '';
    if (text && retry) {
      var b = el('button', 'link-btn', 'Try again');
      b.type = 'button';
      b.addEventListener('click', retry);
      p.appendChild(document.createTextNode(' '));
      p.appendChild(b);
    }
    p.hidden = !text;
  }

  // ---- radio groups (task tabs, slide cards, k, rule) -------------------------------------------

  // Buttons that act as one radio group: arrow keys move and choose, Tab leaves the group.
  function radios(root, onPick) {
    root.addEventListener('click', function (ev) {
      var b = ev.target.closest('[role="radio"]');
      if (b && root.contains(b) && !b.disabled) onPick(b.dataset.value);
    });
    root.addEventListener('keydown', function (ev) {
      var steps = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Home: 'first', End: 'last' };
      if (!(ev.key in steps)) return;
      var list = Array.prototype.filter.call(root.querySelectorAll('[role="radio"]'), function (b) { return !b.disabled; });
      var at = list.indexOf(document.activeElement);
      if (at < 0) return;
      ev.preventDefault();
      var s = steps[ev.key];
      var to = s === 'first' ? 0 : s === 'last' ? list.length - 1 : (at + s + list.length) % list.length;
      list[to].focus();
      onPick(list[to].dataset.value);
    });
  }

  function mark(root, value) {
    var list = root.querySelectorAll('[role="radio"]'), any = false;
    Array.prototype.forEach.call(list, function (b) {
      var on = b.dataset.value === String(value);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      any = any || on;
    });
    if (!any && list.length) list[0].tabIndex = 0;
  }

  function fill(root, items, value) {
    root.textContent = '';
    items.forEach(function (it) {
      var b = el('button', it.cls || null);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.value = String(it.value);
      if (it.node) b.appendChild(it.node); else b.textContent = it.label;
      if (it.aria) b.setAttribute('aria-label', it.aria);
      root.appendChild(b);
    });
    mark(root, value);
  }

  // ---- network ------------------------------------------------------------------------------

  function httpError(status, path) {
    var err = new Error(status === 404 ? 'not found: ' + path : 'HTTP ' + status + ' for ' + path);
    err.status = status;
    return err;
  }

  async function fetchJson(path, o) {
    var res = await fetch(DATA.url + path, { signal: o && o.signal });
    if (!res.ok) throw httpError(res.status, path);
    return res.json();
  }

  // A file of the data tree as an ArrayBuffer; onProgress(received, total) while it streams
  // (total is 0 when the size is unknown).
  async function fetchBytes(path, o) {
    o = o || {};
    var res = await fetch(DATA.url + path, { signal: o.signal });
    if (!res.ok) throw httpError(res.status, path);
    if (!o.onProgress || !res.body || !res.body.getReader) return res.arrayBuffer();
    var total = Number(res.headers.get('Content-Length')) || 0;
    var reader = res.body.getReader(), buf = new Uint8Array(total || 1 << 20), got = 0;
    o.onProgress(0, total);
    for (;;) {
      var step = await reader.read();
      if (step.done) break;
      var chunk = step.value;
      if (got + chunk.length > buf.length) {
        var bigger = new Uint8Array(Math.max(2 * buf.length, got + chunk.length));
        bigger.set(buf.subarray(0, got));
        buf = bigger;
      }
      buf.set(chunk, got);
      got += chunk.length;
      o.onProgress(got, total && got <= total ? total : 0);
    }
    return got === buf.length ? buf.buffer : buf.slice(0, got).buffer;
  }

  // A cached promise, made again only when the last try was aborted.
  function once(obj, name, make) {
    if (!obj[name]) {
      var p = obj[name] = make();
      p.catch(function (err) { if (isAbort(err) && obj[name] === p) obj[name] = null; });
    }
    return obj[name];
  }

  // ---- onnxruntime-web, in workers ----------------------------------------------------------

  var pageEngine = null, forcePage = false;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // onnxruntime in the page itself, for browsers where it cannot start in a worker.
  function startPageEngine() {
    if (!pageEngine) {
      var p = pageEngine = (async function () {
        if (typeof window.ort === 'undefined') await loadScript(C.ORT_URL);
        if (!window.IxtliEngine) await loadScript('engine.js' + VERSION);
        await window.IxtliEngine.init({ ortUrl: C.ORT_URL, wasmPaths: C.ORT_WASM_PATHS });
        return window.IxtliEngine;
      })();
      p.catch(function () { if (pageEngine === p) pageEngine = null; });
    }
    return pageEngine;
  }

  // One worker that runs onnxruntime: one for the small head, one for the U-Net, so that a long
  // U-Net run never delays a new draw.
  function makeEngine(onLost) {
    var worker = null, boot = null, booted = false, created = false, page = null, calls = new Map(), next = 1;

    function rpc(op, args, transfer) {
      return new Promise(function (resolve, reject) {
        var id = next++;
        calls.set(id, { resolve: resolve, reject: reject });
        worker.postMessage({ id: id, op: op, args: args }, transfer || []);
      });
    }

    function failCalls(err) {
      calls.forEach(function (c) { c.reject(err); });
      calls.clear();
    }

    function drop() {
      if (worker) worker.terminate();
      worker = null; boot = null; booted = false; created = false;
    }

    async function start() {
      if (!forcePage && typeof Worker === 'function') {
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
            var err = new Error('the model worker stopped' + (ev.message ? ' (' + ev.message + ')' : ''));
            var was = booted;
            failCalls(err);
            if (was) { drop(); onLost(); }
          };
          var info = await rpc('init', [{ ortUrl: C.ORT_URL, wasmPaths: C.ORT_WASM_PATHS }]);
          booted = true;
          return info;
        } catch (err) {
          drop();
        }
      }
      page = await startPageEngine();
      booted = true;
      return { worker: false, threads: 1 };
    }

    function ready() {
      if (!boot) {
        var p = boot = start();
        p.catch(function () { if (boot === p) boot = null; });
      }
      return boot;
    }

    async function create(key, bytes, eps) {
      await ready();
      if (worker) {
        try {
          // The first model is copied, not moved, so that the page can retry with the same bytes.
          var info = await rpc('create', [key, bytes, eps], created ? [bytes] : []);
          created = true;
          return info;
        } catch (err) {
          if (created || !worker) throw err;
          forcePage = true;            // onnxruntime did not start in a worker: use the page from now on
          drop();
          await ready();
        }
      }
      return page.create(key, bytes, eps);
    }

    function run(key, feeds, transfer) {
      if (worker) return rpc('run', [key, feeds], transfer);
      if (page) return page.run(key, feeds);
      return Promise.reject(new Error('the model is not loaded'));
    }

    function release(key) {
      if (worker) return rpc('release', [key]);
      return page ? page.release(key) : Promise.resolve(false);
    }

    return { ready: ready, create: create, run: run, release: release, inWorker: function () { return !!worker; } };
  }

  var models = new Map();
  var headEngine = makeEngine(function () { models.forEach(function (m) { m.head = null; }); });
  var unetEngine = makeEngine(function () { models.forEach(function (m) { m.unet = null; }); });

  function modelsOf(task) {
    var m = models.get(task);
    if (!m) {
      m = { task: task, info: null, infoP: null, head: null, headInfo: null, unet: null, unetUsed: 0, running: 0,
        wasmOnly: false, listeners: new Set(), size: 0, sizeP: null };
      models.set(task, m);
    }
    return m;
  }

  function loadModelInfo(task) {
    var m = modelsOf(task);
    return once(m, 'infoP', function () {
      return fetchJson('models/' + task + '/model.json').then(function (j) { m.info = j; return j; });
    });
  }

  function ensureHead(task) {
    var m = modelsOf(task);
    if (!m.head) {
      var p = m.head = (async function () {
        var bytes = await fetchBytes('models/' + task + '/head.onnx');
        m.headInfo = await headEngine.create('head:' + task, bytes, ['wasm']);
        return m.headInfo;
      })();
      p.catch(function () { if (m.head === p) m.head = null; });
    }
    return m.head;
  }

  // Size of the U-Net file, for the button text, from a HEAD request.
  function loadUnetSize(task) {
    var m = modelsOf(task);
    if (!m.sizeP) {
      m.sizeP = fetch(DATA.url + 'models/' + task + '/unet.onnx', { method: 'HEAD' }).then(function (res) {
        var n = Number(res.headers.get('Content-Length'));
        if (res.ok && n > 0) m.size = n;
        return m.size;
      }, function () { m.sizeP = null; return 0; });
    }
    return m.sizeP;
  }

  // Keeps at most UNET_KEEP U-Nets in memory (each holds about 100 MB once it has run).
  async function evictUnets(keep) {
    var live = [];
    models.forEach(function (m) { if (m.unet) live.push(m); });
    live.sort(function (a, b) { return a.unetUsed - b.unetUsed; });
    var extra = live.length - UNET_KEEP;
    for (var i = 0; i < live.length && extra > 0; i++) {
      var m = live[i];
      if (m.task === keep || m.running) continue;
      m.unet = null;
      extra--;
      await unetEngine.release('unet:' + m.task).catch(noop);
    }
  }

  // The U-Net session of a task; listeners get ('download', got, total) and then ('start').
  function ensureUnet(task, listener) {
    var m = modelsOf(task);
    if (listener) m.listeners.add(listener);
    if (!m.unet) {
      var p = m.unet = (async function () {
        var t0 = performance.now();
        var bytes = await fetchBytes('models/' + task + '/unet.onnx', {
          onProgress: function (got, total) { m.listeners.forEach(function (f) { f('download', got, total); }); }
        });
        var downloadMs = performance.now() - t0;
        m.size = bytes.byteLength;
        m.listeners.forEach(function (f) { f('start'); });
        await evictUnets(task);
        var info = await unetEngine.create('unet:' + task, bytes, m.wasmOnly ? ['wasm'] : ['webgpu', 'wasm']);
        info.downloadMs = downloadMs;
        info.bytes = m.size;
        return info;
      })();
      p.catch(function () { if (m.unet === p) m.unet = null; });
    }
    var out = m.unet;
    if (listener) {
      var off = function () { m.listeners.delete(listener); };
      out.then(off, off);
    }
    return out;
  }

  // Runs a task's U-Net on a 1 x 3 x 1024 x 1024 input; the result has the 336 x 336 map.
  async function runUnet(task, input, listener) {
    var m = modelsOf(task);
    m.running++;
    try {
      var info = await ensureUnet(task, listener);
      m.unetUsed = Date.now();
      if (listener) listener('run', info);
      var feeds = { thumbnail: { data: input, dims: [1, 3, SIDE, SIDE] } }, out;
      try {
        out = await unetEngine.run('unet:' + task, feeds, info.ep === 'webgpu' ? [] : [input.buffer]);
      } catch (err) {
        if (info.ep !== 'webgpu') throw err;
        // WebGPU failed on this computer: start the U-Net again on WASM.
        m.wasmOnly = true;
        m.unet = null;
        await unetEngine.release('unet:' + task).catch(noop);
        info = await ensureUnet(task, listener);
        if (listener) listener('run', info);
        out = await unetEngine.run('unet:' + task, feeds, [input.buffer]);
      }
      var map = out.outputs.scores && out.outputs.scores.data;
      if (!map || map.length !== GRID * GRID) throw new Error('the U\u2011Net gave a map of the wrong size');
      return { map: map, ms: out.ms, ep: out.ep, threads: out.threads, info: info, worker: unetEngine.inWorker() };
    } finally {
      m.running--;
    }
  }

  // ---- images -------------------------------------------------------------------------------

  // Decodes an image file; exact = true asks for the raw pixel values, without colour management.
  async function decodeImage(blob, exact) {
    if (typeof createImageBitmap === 'function') {
      if (exact) {
        try {
          var raw = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
          return { image: raw, w: raw.width, h: raw.height, done: function () { raw.close(); } };
        } catch (e) { /* options not supported: decode as usual */ }
      }
      try {
        var bmp = await createImageBitmap(blob);
        return { image: bmp, w: bmp.width, h: bmp.height, done: function () { bmp.close(); } };
      } catch (e) { /* try an <img> below */ }
    }
    var url = URL.createObjectURL(blob), img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new Error('your browser cannot read this image');
    }
    return { image: img, w: img.naturalWidth, h: img.naturalHeight, done: function () { URL.revokeObjectURL(url); } };
  }

  // The picture stretched to SIDE x SIDE on white, as RGBA bytes: what the U-Net expects.
  function squareRgba(pic) {
    var c = document.createElement('canvas');
    c.width = c.height = SIDE;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pic.image, 0, 0, SIDE, SIDE);
    return ctx.getImageData(0, 0, SIDE, SIDE).data;
  }

  // RGB in [0, 1], channels first: the U-Net's input tensor.
  function toTensor(rgba) {
    var n = SIDE * SIDE, out = new Float32Array(3 * n);
    for (var p = 0; p < n; p++) {
      out[p] = rgba[4 * p] / 255;
      out[n + p] = rgba[4 * p + 1] / 255;
      out[2 * n + p] = rgba[4 * p + 2] / 255;
    }
    return out;
  }

  // A JPEG copy of the picture, longest side at most 1600 pixels, for display.
  function displayCopy(pic) {
    var s = Math.min(1, 1600 / Math.max(pic.w, pic.h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(pic.w * s));
    c.height = Math.max(1, Math.round(pic.h * s));
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pic.image, 0, 0, c.width, c.height);
    return new Promise(function (resolve) {
      c.toBlob(function (b) { resolve(b ? URL.createObjectURL(b) : c.toDataURL('image/jpeg', 0.9)); }, 'image/jpeg', 0.9);
    });
  }

  // ---- state --------------------------------------------------------------------------------

  var state = {
    tasks: [], task: null, slide: null, entry: null, k: K_DEFAULT, rule: 'sample',
    draw: null, result: null, boxes: [], gen: 0, ctrl: null, showAll: false, keepHash: false, cardsFor: null
  };
  var entries = new Map();
  var drawSeq = 0, pendingTimer = 0;
  var stage, ownStage;

  // Everything loaded for one slide; the last SLIDE_CACHE slides stay in memory.
  function entryFor(task, slide) {
    var key = task.task + '/' + slide.short_id, e = entries.get(key);
    if (e) {
      entries.delete(key);
      entries.set(key, e);
      return e;
    }
    e = {
      key: key, task: task.task, slide: slide, n: slide.n_tiles,
      path: 'slides/' + task.task + '/' + slide.short_id + '/',
      tileUrl: new Map(), tileWait: new Map(), tileQueue: [], inflight: 0, signal: null
    };
    entries.set(key, e);
    while (entries.size > SLIDE_CACHE) {
      var oldKey = entries.keys().next().value, old = entries.get(oldKey);
      entries.delete(oldKey);
      old.tileUrl.forEach(function (u) { URL.revokeObjectURL(u); });
      old.tileUrl.clear();
    }
    return e;
  }

  function temperature(e) {
    return (e.meta && e.meta.paper && e.meta.paper.temperature) || 0.5;
  }

  function loadBase(e) {
    return once(e, 'baseP', async function () {
      var sig = e.signal;
      var got = await Promise.all([
        fetchJson(e.path + 'meta.json', { signal: sig }),
        fetchBytes(e.path + 'scores.f16', { signal: sig }),
        fetchBytes(e.path + 'coords.i32', { signal: sig })
      ]);
      var meta = got[0], map = L.decodeF16(got[1]), coords = new Int32Array(got[2]);
      if (map.length !== GRID * GRID) throw new Error('the score map has the wrong size');
      if (coords.length !== 2 * meta.n_tiles) throw new Error('the tile list does not match this slide');
      e.meta = meta;
      e.n = meta.n_tiles;
      e.coords = coords;
      e.size0 = meta.tile_size_level0;
      e.cells = L.tileCells(coords, meta.level0);
      e.tissue = L.tissueCells(coords, meta.level0, e.size0);
      e.preMap = map;
      useMap(e, e.unetRun && e.useUnet ? e.unetRun.map : map, e.unetRun && e.useUnet ? 'browser' : 'precomputed');
      return e;
    });
  }

  // Only the int8 features and their scales are kept; rows are turned into floats when drawn.
  function loadFeatures(e) {
    return once(e, 'featP', async function () {
      var sig = e.signal, t0 = performance.now();
      e.featGot = 0;
      e.featTotal = 0;
      var got = await Promise.all([
        fetchBytes(e.path + 'features.i8', {
          signal: sig,
          onProgress: function (a, b) {
            e.featGot = a;
            e.featTotal = b;
            if (e === state.entry) renderLoad();
          }
        }),
        fetchBytes(e.path + 'features_scale.f32', { signal: sig })
      ]);
      var q = new Int8Array(got[0]), scale = new Float32Array(got[1]);
      if (q.length !== e.n * DIM || scale.length !== e.n) throw new Error('the tile features do not match this slide');
      e.q = q;
      e.scale = scale;
      e.featMs = performance.now() - t0;
      e.featBytes = got[0].byteLength + got[1].byteLength;
      return e;
    });
  }

  function useMap(e, map, source) {
    e.map = map;
    e.mapSource = source;
    e.scores = L.tileScores(map, e.cells);
    var r = L.range(map, e.tissue, 0.02, 0.98);
    e.heat = L.heatPixels(map, e.tissue, r[0], r[1]);
  }

  // ---- choosing a slide ---------------------------------------------------------------------

  function findTask(id) {
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].task === id) return state.tasks[i];
    return null;
  }
  function findSlide(task, id) {
    for (var i = 0; i < task.slides.length; i++) if (task.slides[i].short_id === id) return task.slides[i];
    return null;
  }

  function selectSlide(task, slide, how) {
    how = how || {};
    var cur = state.entry;
    if (cur && !how.force && cur.task === task.task && cur.slide === slide) return;
    if (how.user) state.keepHash = true;
    state.gen++;
    var gen = state.gen;
    if (state.ctrl) state.ctrl.abort();
    if (cur) { cur.tileQueue = []; cur.tileWait.clear(); }
    state.ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var taskChanged = state.task !== task;
    state.task = task;
    state.slide = slide;
    var e = entryFor(task, slide);
    e.signal = state.ctrl ? state.ctrl.signal : undefined;
    state.entry = e;
    state.draw = null;
    state.result = null;
    state.showAll = false;
    clearTimeout(pendingTimer);
    $('result').classList.remove('pending');
    hidePop();
    if (taskChanged) {
      renderTabs();
      renderCards();
      loadModelInfo(task.task).then(function () { if (state.task === task) renderTaskNote(); }, noop);
      if (!own.touched) setOwnTask(task, false);
    }
    mark($('slide-cards'), slide.short_id);
    renderTaskNote();
    renderSlideHead();
    renderStage();
    renderResult();
    renderGallery();
    renderSelector();
    renderLoad();
    writeHash();

    ensureHead(task.task).catch(noop);
    var base = loadBase(e), feats = loadFeatures(e);
    base.then(function () {
      if (gen !== state.gen) return;
      if (!e.noise) e.noise = L.gumbel(e.n);
      renderSlideHead();
      renderStage();
      renderRefs();
      renderSelector();
      newDraw(false);
    }, function (err) {
      if (gen !== state.gen || isAbort(err)) return;
      e.error = err;
      renderLoad();
      renderResult();
      note('result-error', 'This slide could not be loaded (' + message(err) + ').', retrySlide);
    });
    Promise.all([base, feats]).then(function () {
      if (gen !== state.gen) return;
      renderLoad();
      requestHead();
    }, function (err) {
      if (gen !== state.gen || isAbort(err) || e.error) return;
      e.featError = err;
      renderLoad();
      renderResult();
      renderGallery();
      note('result-error', 'The tile features could not be loaded (' + message(err) + '), so there is no prediction.', retrySlide);
    });
  }

  function retrySlide() {
    var e = state.entry;
    if (!e) return;
    e.baseP = e.featP = null;
    e.error = e.featError = null;
    note('result-error', '');
    selectSlide(state.task, state.slide, { force: true });
  }

  // ---- the draw and the head ----------------------------------------------------------------

  // A new draw of k tiles. fresh = true draws new Gumbel noise ("Draw again"); otherwise the noise
  // stays, so changing k or the rule keeps the draw comparable.
  function newDraw(fresh) {
    var e = state.entry;
    if (!e || !e.scores) return;
    if (fresh || !e.noise) e.noise = L.gumbel(e.n);
    var idx = L.drawTiles(e.scores, state.k, state.rule, temperature(e), e.noise);
    state.draw = { e: e, idx: idx, k: idx.length, rule: state.rule, seq: ++drawSeq, map: e.mapSource };
    renderReadLine();
    renderRefs();
    clearTimeout(pendingTimer);
    if (state.result && state.result.e === e) {
      // The last result stays on screen for a moment, so that a quick update does not flicker.
      pendingTimer = setTimeout(function () {
        if (state.result && state.result.d === state.draw) return;
        $('result').classList.add('pending');
        renderBoxes();
      }, PENDING_MS);
    } else {
      renderBoxes();
    }
    requestHead();
  }

  var head = { busy: false, again: false };

  // Runs the head on the current draw; while it runs, newer draws wait and only the latest runs.
  async function requestHead() {
    if (head.busy) { head.again = true; return; }
    head.busy = true;
    try {
      do {
        head.again = false;
        var d = state.draw, e = d && d.e;
        if (!d || !e.q || e !== state.entry || (state.result && state.result.d === d)) break;
        try {
          await ensureHead(e.task);
          if (d !== state.draw) continue;
          var feats = L.dequantize(e.q, e.scale, d.idx, DIM);
          var out = await headEngine.run('head:' + e.task,
            { features: { data: feats, dims: [d.idx.length, DIM] } }, [feats.buffer]);
          if (d === state.draw) showResult(d, out);
        } catch (err) {
          if (d === state.draw) {
            clearTimeout(pendingTimer);
            $('result').classList.remove('pending');
            note('result-error', 'The model could not run in this browser (' + message(err) + ').', function () {
              note('result-error', '');
              requestHead();
            });
          }
        }
      } while (head.again);
    } finally {
      head.busy = false;
    }
  }

  function showResult(d, out) {
    clearTimeout(pendingTimer);
    var probs = Array.prototype.slice.call(out.outputs.probabilities.data);
    var w = L.softmax(out.outputs.attention.data), order = [], rank = new Uint32Array(w.length);
    for (var j = 0; j < w.length; j++) order.push(j);
    order.sort(function (a, b) { return w[b] - w[a] || a - b; });
    order.forEach(function (jj, pos) { rank[jj] = pos + 1; });
    var hi = modelsOf(d.e.task).headInfo;
    state.result = {
      e: d.e, d: d, probs: probs, w: w, order: order, rank: rank, ms: out.ms, ep: out.ep,
      threads: out.threads, createMs: hi ? hi.ms : null, worker: headEngine.inWorker()
    };
    $('result').classList.remove('pending');
    note('result-error', '');
    renderResult();
    renderBoxes();
    renderGallery();
    loadUnetSize(d.e.task).then(function () { if (state.entry === d.e) renderSelector(); });
  }

  // ---- rendering: picker, head of the run ---------------------------------------------------

  function renderTabs() {
    var root = $('task-tabs');
    if (!root.children.length) {
      fill(root, state.tasks.map(function (t) {
        var box = document.createDocumentFragment();
        box.appendChild(el('span', 't1', taskShort(t)));
        box.appendChild(el('span', 't2', taskWhat(t)));
        return { value: t.task, node: box, aria: t.title };
      }), state.task.task);
    }
    mark(root, state.task.task);
  }

  function renderTaskNote() {
    var t = state.task, m = modelsOf(t.task), root = $('task-note'), text = 'Slides from ' + t.dataset + '.';
    if (m.info && m.info.auroc_256 && typeof m.info.auroc_256.test === 'number') {
      text += ' Test AUROC of this model at 256 tiles: ' + m.info.auroc_256.test.toFixed(3) +
        ' (1 is a perfect ranking of the slides, 0.5 is chance).';
    }
    // On phones the tabs show only the short names, so the note starts with the task itself.
    root.textContent = '';
    root.appendChild(el('span', 'task-what', taskWhat(t) + '. '));
    root.appendChild(document.createTextNode(text));
  }

  function renderCards() {
    var t = state.task, root = $('slide-cards');
    if (state.cardsFor === t) return;
    state.cardsFor = t;
    fill(root, t.slides.map(function (s) {
      var name = L.slideName(s.short_id), label = t.class_labels[s.label] || s.label_name;
      var box = document.createDocumentFragment(), pic = el('span', 'card-pic'), img = el('img');
      img.src = DATA.url + 'slides/' + t.task + '/' + s.short_id + '/thumb_small.jpg';
      img.alt = 'Thumbnail of slide ' + name;
      img.width = s.small[0];
      img.height = s.small[1];
      img.decoding = 'async';
      pic.appendChild(img);
      box.appendChild(pic);
      var text = el('span', 'card-text');
      text.appendChild(el('span', 'card-name', name));
      text.appendChild(el('span', 'card-fact', 'True label: ' + label));
      text.appendChild(el('span', 'card-fact', L.fmtInt(s.n_tiles) + ' tiles'));
      box.appendChild(text);
      return { value: s.short_id, node: box, cls: 'card', aria: name + ', true label ' + label + ', ' + L.fmtInt(s.n_tiles) + ' tiles' };
    }), state.slide ? state.slide.short_id : '');
  }

  function renderSlideHead() {
    var t = state.task, s = state.slide, e = state.entry;
    $('slide-title').textContent = L.slideName(s.short_id);
    var bits = [taskShort(t), 'True label: ' + (t.class_labels[s.label] || s.label_name), L.fmtInt(e.n) + '\u00a0tiles'];
    if (s.short_id !== L.slideName(s.short_id) && /^TCGA-/.test(s.short_id)) bits.push(s.short_id);
    $('slide-meta').textContent = bits.join(SEP);
  }

  function renderControls() {
    mark($('k-group'), state.k);
    mark($('rule-group'), state.rule);
    var topk = state.rule === 'topk';
    $('draw-again').disabled = topk;
    $('draw-again').title = topk ? 'Top-k always picks the same tiles' : '';
    $('rule-note').textContent = topk
      ? 'Top-k: the k highest scores, no randomness, so every run picks the same tiles.'
      : 'As in the paper: a random draw that favors high scores, with chances softmax(score / 0.5). Each draw differs.';
  }

  function renderLoad() {
    var e = state.entry;
    if (!e || e.error || e.featError || (e.q && e.meta)) { progress('load-progress', null); return; }
    if (e.featTotal) {
      progress('load-progress', 'Loading the tile features: ' + L.fmtBytes(e.featGot) + ' of ' + L.fmtBytes(e.featTotal),
        e.featGot / e.featTotal);
    } else {
      progress('load-progress', 'Loading the slide', null);
    }
  }

  // ---- rendering: the slide view ------------------------------------------------------------

  function renderStage() {
    var e = state.entry, s = state.slide;
    var dims = (e.meta && e.meta.display) || s.small, name = L.slideName(s.short_id);
    var small = DATA.url + e.path + 'thumb_small.jpg', big = DATA.url + e.path + 'thumb.jpg';
    var alt = 'Thumbnail of slide ' + name;
    stage.setImage(e.bigReady ? big : small, dims[0], dims[1], alt);
    if (!e.bigReady && !e.bigWait) {
      e.bigWait = true;
      var im = new Image();
      im.onload = function () {
        e.bigReady = true;
        e.bigWait = false;
        if (state.entry === e) stage.setImage(big, dims[0], dims[1], alt);
      };
      im.onerror = function () { e.bigWait = false; };
      im.src = big;
    }
    stage.setHeat(e.heat || null);
    renderBoxes();
    checkDark(e);
  }

  // Some scanners leave the glass they skip black. Say so when much of the thumbnail is black.
  function checkDark(e) {
    if (e.dark == null) {
      e.dark = false;
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = function () {
        try {
          var c = document.createElement('canvas'), n = 32;
          c.width = c.height = n;
          var ctx = c.getContext('2d');
          ctx.drawImage(im, 0, 0, n, n);
          var px = ctx.getImageData(0, 0, n, n).data, black = 0;
          for (var i = 0; i < px.length; i += 4) if (Math.max(px[i], px[i + 1], px[i + 2]) < 24) black++;
          e.dark = black / (n * n) > 0.2;
        } catch (err) {
          e.dark = false;
        }
        if (state.entry === e) $('stage-dark').hidden = !e.dark;
      };
      im.src = DATA.url + e.path + 'thumb_small.jpg';
    }
    $('stage-dark').hidden = !e.dark;
  }

  function renderBoxes() {
    var e = state.entry, d = state.draw;
    if (!e || !d || d.e !== e || !e.coords) {
      state.boxes = [];
      stage.setBoxes([]);
      $('stage-canvas').setAttribute('aria-label', 'Score map of the slide');
      return;
    }
    var r = state.result && state.result.d === d ? state.result : null;
    var w0 = e.meta.level0[0], h0 = e.meta.level0[1], s0 = e.size0, wmax = 0, boxes = [], j;
    if (r) for (j = 0; j < r.w.length; j++) wmax = Math.max(wmax, r.w[j]);
    for (j = 0; j < d.idx.length; j++) {
      var i = d.idx[j], x = e.coords[2 * i], y = e.coords[2 * i + 1];
      boxes.push({
        tile: i, j: j, x0: x / w0, y0: y / h0, x1: (x + s0) / w0, y1: (y + s0) / h0,
        v: r ? Math.sqrt(r.w[j] / wmax) : 0.35, w: r ? r.w[j] : null
      });
    }
    boxes.sort(function (a, b) { return a.v - b.v; });
    state.boxes = boxes;
    stage.setBoxes(boxes);
    $('stage-canvas').setAttribute('aria-label', 'Score map of the slide and the ' + d.idx.length + ' tiles drawn');
    if (pop.tile >= 0) {
      var b = findBox(pop.tile);
      if (b) showPop(b, pop.pinned); else hidePop();
    }
  }

  function findBox(tile) {
    for (var i = 0; i < state.boxes.length; i++) if (state.boxes[i].tile === tile) return state.boxes[i];
    return null;
  }

  // ---- the tile popover ---------------------------------------------------------------------

  var pop = { tile: -1, pinned: false, box: null };

  function onPoint(box, click) {
    if (click) {
      if (!box || (pop.pinned && pop.tile === box.tile)) hidePop();
      else showPop(box, true);
      return;
    }
    if (pop.pinned) return;
    if (box) showPop(box, false); else hidePop();
  }

  function showPop(box, pinned) {
    var e = state.entry, r = state.result, d = state.draw, node = $('tile-pop');
    var hasW = r && r.d === d && box.w != null;
    var changed = pop.tile !== box.tile;
    pop.tile = box.tile;
    pop.pinned = pinned;
    pop.box = box;
    stage.setHover(box.tile);
    $('pop-main').textContent = hasW ? 'Attention ' + L.fmtProb(box.w) : 'Attention: computing';
    $('pop-sub').textContent = (hasW ? 'Rank ' + r.rank[box.j] + ' of ' + d.idx.length + SEP : '') +
      'U\u2011Net score\u00a0' + e.scores[box.tile].toFixed(2);
    var img = $('pop-img'), pic = img.parentNode;
    img.alt = 'Tile ' + (hasW ? 'ranked ' + r.rank[box.j] + ' by attention' : 'drawn') + ' from slide ' + L.slideName(e.slide.short_id);
    if (changed) {
      img.removeAttribute('src');
      pic.classList.remove('empty');
      var tile = box.tile;
      wantTile(e, tile, function (url) {
        if (pop.tile !== tile || state.entry !== e) return;
        if (url) img.src = url;
        else { pic.classList.add('empty'); pic.dataset.empty = tilesMessage(e, true); }
      }, true);
    }
    node.hidden = false;
    placePop();
  }

  function placePop() {
    var node = $('tile-pop'), box = pop.box;
    if (node.hidden || !box) return;
    var viewer = $('viewer'), st = $('stage'), c = stage.center(box);
    var ox = st.offsetLeft, oy = st.offsetTop, pw = node.offsetWidth, ph = node.offsetHeight;
    var vw = viewer.clientWidth, gap = 12, x, y;
    var cx = ox + c.x, cy = oy + c.y;
    if (cx + c.half + gap + pw <= vw) x = cx + c.half + gap;
    else if (cx - c.half - gap - pw >= 0) x = cx - c.half - gap - pw;
    if (x != null) {
      y = Math.max(oy, Math.min(oy + st.offsetHeight - ph, cy - ph / 2));
      if (y < 0) y = 0;
    } else {
      // No room at the sides (a phone): above or below the tile.
      x = Math.max(0, Math.min(vw - pw, cx - pw / 2));
      y = cy - c.half - gap - ph >= 0 ? cy - c.half - gap - ph : cy + c.half + gap;
    }
    node.style.left = Math.round(x) + 'px';
    node.style.top = Math.round(y) + 'px';
  }

  function hidePop() {
    pop.tile = -1;
    pop.pinned = false;
    pop.box = null;
    $('tile-pop').hidden = true;
    if (stage) stage.setHover(-1);
  }

  // ---- tile images, with HTTP Range requests ------------------------------------------------

  function tilesMessage(e, isShort) {
    if (e.tilesOff === 'missing') return isShort ? 'Tile image not available yet' : 'The tile images of this slide are not online yet. Everything else works.';
    if (e.tilesOff === 'norange') return isShort ? 'Tile image not available' : 'This server does not send parts of files (HTTP Range), so tile images cannot be shown.';
    return isShort ? 'Tile image could not load' : 'Some tile images could not be loaded.';
  }

  function tilesReady(e) {
    if (!e.offP) {
      var p = e.offP = fetchBytes(e.path + 'tiles_offsets.u32', { signal: e.signal }).then(function (buf) {
        var off = new Uint32Array(buf);
        if (off.length !== e.n + 1) throw new Error('the tile index does not match this slide');
        e.offsets = off;
        return off;
      });
      p.catch(function (err) {
        if (isAbort(err)) { if (e.offP === p) e.offP = null; return; }
        e.tilesOff = err.status === 404 ? 'missing' : 'error';
        failWaiting(e);
      });
    }
    return e.offP;
  }

  function failWaiting(e) {
    var waiting = e.tileWait;
    e.tileWait = new Map();
    e.tileQueue = [];
    waiting.forEach(function (cbs) { cbs.forEach(function (cb) { cb(null); }); });
    if (e === state.entry) renderGalleryNote();
  }

  // Calls cb(url) with a blob URL of tile i's JPEG, or cb(null) when it cannot load.
  function wantTile(e, i, cb, urgent) {
    var u = e.tileUrl.get(i);
    if (u) { cb(u); return; }
    if (e.tilesOff) { cb(null); return; }
    var list = e.tileWait.get(i);
    if (list) {
      list.push(cb);
    } else {
      e.tileWait.set(i, [cb]);
      if (urgent) e.tileQueue.unshift(i); else e.tileQueue.push(i);
    }
    tilesReady(e).then(function () { pump(e); }, noop);
  }

  // Starts requests for queued tiles, at most MAX_REQUESTS at a time; neighbours in the file share
  // a request.
  function pump(e) {
    if (e !== state.entry || !e.offsets || e.tilesOff) return;
    var free = MAX_REQUESTS - e.inflight;
    if (free <= 0 || !e.tileQueue.length) return;
    var off = e.offsets;
    var items = e.tileQueue.map(function (i, pos) { return { i: i, pos: pos, start: off[i], end: off[i + 1] }; });
    var groups = L.mergeRanges(items, MERGE_GAP, MERGE_SPAN);
    groups.forEach(function (g) {
      g.pos = Infinity;
      g.items.forEach(function (t) { g.pos = Math.min(g.pos, t.pos); });
    });
    groups.sort(function (a, b) { return a.pos - b.pos; });
    var taken = new Set();
    groups.slice(0, free).forEach(function (g) {
      g.items.forEach(function (t) { taken.add(t.i); });
      fetchTiles(e, g);
    });
    e.tileQueue = e.tileQueue.filter(function (i) { return !taken.has(i); });
  }

  async function fetchTiles(e, g) {
    e.inflight++;
    try {
      var res = await fetch(DATA.url + e.path + 'tiles.bin', {
        headers: { Range: 'bytes=' + g.start + '-' + (g.end - 1) }, signal: e.signal
      });
      if (res.status !== 206) {
        if (res.body && res.body.cancel) res.body.cancel().catch(noop);
        var err = httpError(res.status, e.path + 'tiles.bin');
        err.kind = res.status === 404 ? 'missing' : res.ok ? 'norange' : 'error';
        throw err;
      }
      var buf = await res.arrayBuffer();
      if (buf.byteLength !== g.end - g.start) throw new Error('a tile request came back incomplete');
      g.items.forEach(function (t) {
        var url = URL.createObjectURL(new Blob([new Uint8Array(buf, t.start - g.start, t.end - t.start)], { type: 'image/jpeg' }));
        e.tileUrl.set(t.i, url);
        var cbs = e.tileWait.get(t.i) || [];
        e.tileWait.delete(t.i);
        cbs.forEach(function (cb) { cb(url); });
      });
    } catch (err) {
      if (isAbort(err)) {
        g.items.forEach(function (t) { e.tileWait.delete(t.i); });
      } else if (err.kind === 'missing' || err.kind === 'norange') {
        e.tilesOff = err.kind;
        failWaiting(e);
      } else {
        e.tilesSome = true;
        g.items.forEach(function (t) {
          var cbs = e.tileWait.get(t.i) || [];
          e.tileWait.delete(t.i);
          cbs.forEach(function (cb) { cb(null); });
        });
        if (e === state.entry) renderGalleryNote();
      }
    } finally {
      e.inflight--;
      pump(e);
    }
  }

  // ---- rendering: the result ----------------------------------------------------------------

  function renderResult() {
    var e = state.entry, t = state.task, r = state.result && state.result.e === e ? state.result : null;
    var box = $('result'), verdict = $('verdict'), probs = $('probs');
    box.dataset.state = r ? 'ready' : e && (e.error || e.featError) ? 'error' : 'loading';
    verdict.textContent = '';
    probs.textContent = '';
    var pred = r ? L.argmax(r.probs) : -1, truth = state.slide.label;
    if (r) {
      verdict.appendChild(el('span', 'v-name', t.class_labels[pred]));
      verdict.appendChild(el('span', 'v-p', L.fmtProb(r.probs[pred])));
      verdict.appendChild(el('span', 'tag ' + (pred === truth ? 'good' : 'bad'), pred === truth ? 'Correct' : 'Incorrect'));
      box.dataset.seq = String(r.d.seq);
    } else {
      delete box.dataset.seq;
      verdict.appendChild(el('span', 'v-p', e && (e.error || e.featError) ? 'No prediction' : 'Reading the slide'));
    }
    t.class_labels.forEach(function (name, c) {
      var p = r ? r.probs[c] : null, row = el('div', 'prob' + (c === pred ? ' pred' : ''));
      if (r) row.dataset.p = String(p);
      var top = el('div', 'prob-top'), nm = el('span', 'prob-name');
      nm.appendChild(el('span', null, name));
      if (c === truth) nm.appendChild(el('span', 'truth', 'True label'));
      top.appendChild(nm);
      top.appendChild(el('span', 'prob-v', r ? L.fmtProb(p) : '\u2013'));
      var bar = el('div', 'pbar'), fillBar = el('i');
      bar.setAttribute('aria-hidden', 'true');
      fillBar.style.width = r ? (100 * p).toFixed(2) + '%' : '0';
      bar.appendChild(fillBar);
      row.appendChild(top);
      row.appendChild(bar);
      probs.appendChild(row);
    });
    renderReadLine();
    renderRefs();
    renderTiming();
  }

  function renderReadLine() {
    var e = state.entry, k = state.draw && state.draw.e === e ? state.draw.k : state.k;
    $('read-line').textContent = 'Read ' + L.fmtInt(k) + ' of ' + L.fmtInt(e.n) + ' tiles (' + L.fmtShare(k, e.n) + ')';
  }

  function renderRefs() {
    var e = state.entry, dl = $('refs'), labels = state.task.class_labels;
    dl.textContent = '';
    if (!e.meta || !e.meta.paper) return;
    var paper = e.meta.paper, mean = paper.ixtli_mean_probabilities && paper.ixtli_mean_probabilities[String(state.k)];
    function add(title, probs) {
      dl.appendChild(el('dt', null, title));
      var dd = el('dd');
      labels.forEach(function (name, c) { dd.appendChild(el('span', null, name + ' ' + L.fmtProb(probs[c]))); });
      dl.appendChild(dd);
    }
    if (mean) add('Paper\u2019s evaluation of this slide (mean of ' + (paper.draws || 30) + ' draws of ' + state.k + ' tiles)', mean);
    if (paper.full_bag_probabilities) add('Same head trained on all ' + L.fmtInt(e.n) + ' tiles', paper.full_bag_probabilities);
  }

  function renderTiming() {
    var e = state.entry, r = state.result && state.result.e === e ? state.result : null, bits = [];
    if (e.featMs != null) bits.push('Tile features: ' + L.fmtBytes(e.featBytes) + ' in ' + L.fmtMs(e.featMs));
    if (r) bits.push('Attention head: ' + L.fmtMs(r.ms) + ' on ' + (r.ep === 'webgpu' ? 'WebGPU' : 'WASM'));
    if (e.mapSource) bits.push('Score map: ' + (e.mapSource === 'browser' ? 'computed in your browser' : 'precomputed'));
    $('timing').textContent = bits.join(SEP);
  }

  // ---- rendering: the gallery ---------------------------------------------------------------

  var seen = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(function (list) {
      list.forEach(function (ent) {
        if (!ent.isIntersecting) return;
        seen.unobserve(ent.target);
        loadTileImage(ent.target);
      });
    }, { rootMargin: '300px 0px' })
    : null;

  function loadTileImage(li) {
    var e = state.entry, img = li.querySelector('img');
    wantTile(e, Number(li.dataset.tile), function (url) {
      if (!url) { li.classList.add('noimg'); return; }
      img.addEventListener('load', function () { img.classList.add('loaded'); }, { once: true });
      img.src = url;
    }, false);
  }

  function renderGallery() {
    var e = state.entry, r = state.result && state.result.e === e ? state.result : null;
    var list = $('gallery'), more = $('gallery-more');
    if (seen) seen.disconnect();
    list.textContent = '';
    if (!r) {
      more.hidden = true;
      renderGalleryNote();
      return;
    }
    var k = r.order.length, shown = state.showAll ? k : Math.min(GALLERY_FIRST, k), wmax = r.w[r.order[0]];
    var items = [];
    for (var p = 0; p < shown; p++) {
      var j = r.order[p], li = el('li', 'tile'), pic = el('span', 'tile-pic'), img = el('img');
      li.dataset.tile = String(r.d.idx[j]);
      img.alt = 'Tile ranked ' + (p + 1) + ' of ' + k + ', attention ' + L.fmtProb(r.w[j]);
      img.decoding = 'async';
      pic.appendChild(img);
      pic.appendChild(el('span', 'tile-rank', String(p + 1)));
      var wl = el('span', 'tile-w'), bar = el('span', 'wbar'), fillBar = el('i');
      bar.setAttribute('aria-hidden', 'true');
      fillBar.style.width = (100 * r.w[j] / wmax).toFixed(1) + '%';
      bar.appendChild(fillBar);
      wl.appendChild(bar);
      wl.appendChild(el('span', null, L.fmtProb(r.w[j])));
      li.appendChild(pic);
      li.appendChild(wl);
      list.appendChild(li);
      items.push(li);
    }
    items.forEach(function (li) { if (seen) seen.observe(li); else loadTileImage(li); });
    more.hidden = k <= GALLERY_FIRST;
    more.textContent = state.showAll ? 'Show the first ' + GALLERY_FIRST : 'Show all ' + k + ' tiles';
    more.setAttribute('aria-expanded', state.showAll ? 'true' : 'false');
    renderGalleryNote();
  }

  function renderGalleryNote() {
    var e = state.entry, r = state.result && state.result.e === e;
    var text = '';
    if (e.tilesOff || e.tilesSome) text = tilesMessage(e, false);
    else if (e.error || e.featError) text = 'No tiles to show for this slide.';
    else if (!r) text = 'The tiles appear here once the prediction is ready.';
    note('gallery-note', text);
  }

  // ---- the selector, run in the browser -----------------------------------------------------

  var unetBusy = null, unetTimer = 0;

  function setUnetBusy(kind) {
    unetBusy = kind;
    $('own-drop').classList.toggle('busy', !!kind);
    $('own-file').disabled = !!kind;
    Array.prototype.forEach.call($('own-task').querySelectorAll('button'), function (b) { b.disabled = !!kind; });
    renderSelector();
  }

  function renderSelector() {
    var e = state.entry, t = state.task, m = modelsOf(t.task), btn = $('unet-run');
    if (!e) return;
    btn.disabled = !!unetBusy || !e.preMap;
    btn.textContent = e.unetRun ? 'Run the U\u2011Net again' : 'Run the U\u2011Net on this slide';
    $('unet-size').textContent = m.size
      ? 'Downloads ' + L.fmtBytes(m.size) + ' once, then runs here. On a processor this takes 5 to 30 seconds.'
      : 'Downloads about 50 MB once, then runs here. On a processor this takes 5 to 30 seconds.';
    if (unetBusy) {
      if (unetBusy === 'own') $('unet-status').textContent = 'The U\u2011Net is busy with your own image below. This button works again when it is done.';
      return;
    }
    var status = $('unet-status');
    status.textContent = '';
    delete status.dataset.r;
    if (e.unetError) {
      status.textContent = 'The U\u2011Net could not run here (' + e.unetError + ').';
      return;
    }
    var u = e.unetRun;
    if (!u) return;
    status.dataset.r = String(u.r);
    status.appendChild(document.createTextNode('Done in '));
    status.appendChild(el('b', null, L.fmtMs(u.ms)));
    status.appendChild(document.createTextNode(' on ' + backendName(u.ep, u.threads) + '. Agreement with the precomputed map: '));
    status.appendChild(el('b', null, 'r = ' + u.r.toFixed(6)));
    status.appendChild(document.createTextNode(' (correlation; 1 means the same map), largest difference ' +
      u.maxAbs.toFixed(3) + '. '));
    var bits = [];
    if (u.info && u.info.downloadMs != null) bits.push('Download: ' + L.fmtBytes(u.info.bytes) + ' in ' + L.fmtMs(u.info.downloadMs));
    if (u.info && u.info.ms != null) bits.push('Setup: ' + L.fmtMs(u.info.ms));
    if (bits.length) status.appendChild(document.createTextNode(bits.join('. ') + '. '));
    status.appendChild(document.createTextNode(e.useUnet ? 'The view above uses this map. ' : 'The view above uses the precomputed map. '));
    var b = el('button', 'link-btn', e.useUnet ? 'Use the precomputed map' : 'Use the map computed here');
    b.type = 'button';
    b.addEventListener('click', function () {
      e.useUnet = !e.useUnet;
      useMap(e, e.useUnet ? u.map : e.preMap, e.useUnet ? 'browser' : 'precomputed');
      renderStage();
      renderSelector();
      renderTiming();
      newDraw(false);
    });
    status.appendChild(b);
  }

  async function runSelector() {
    var e = state.entry, task = state.task;
    if (unetBusy || !e || !e.preMap) return;
    setUnetBusy('slide');
    e.unetError = null;
    $('unet-status').textContent = '';
    var name = L.slideName(e.slide.short_id);
    progress('unet-progress', 'Reading the thumbnail of ' + name, null);
    try {
      var res = await fetch(DATA.url + e.path + 'unet_input.png');
      if (!res.ok) throw httpError(res.status, e.path + 'unet_input.png');
      var pic = await decodeImage(await res.blob(), true);
      var rgba;
      try { rgba = squareRgba(pic); } finally { pic.done(); }
      var out = await runUnet(task.task, toTensor(rgba), unetListener('unet-progress', name));
      e.unetRun = {
        map: out.map, ms: out.ms, ep: out.ep, threads: out.threads, info: out.info,
        r: L.pearson(out.map, e.preMap), maxAbs: L.maxAbsDiff(out.map, e.preMap)
      };
      e.useUnet = true;
      if (state.entry === e) {
        useMap(e, out.map, 'browser');
        renderStage();
        renderTiming();
        newDraw(false);
      }
    } catch (err) {
      e.unetError = message(err);
    } finally {
      clearInterval(unetTimer);
      progress('unet-progress', null);
      setUnetBusy(null);
    }
  }

  // Progress of a U-Net run, shown in the status block `prefix`.
  function unetListener(prefix, what) {
    return function (phase, a, b) {
      clearInterval(unetTimer);
      if (phase === 'download') {
        progress(prefix, 'Downloading the U\u2011Net: ' + L.fmtBytes(a) + (b ? ' of ' + L.fmtBytes(b) : ''), b ? a / b : null);
      } else if (phase === 'start') {
        progress(prefix, 'Starting the U\u2011Net', null);
      } else if (phase === 'run') {
        var t0 = performance.now(), where = backendName(a.ep, a.threads);
        var tick = function () {
          progress(prefix, 'Running the U\u2011Net on ' + what + ' with ' + where + ': ' +
            ((performance.now() - t0) / 1000).toFixed(1) + ' s', null);
        };
        tick();
        unetTimer = setInterval(tick, 200);
      }
    };
  }

  // ---- your own slide -----------------------------------------------------------------------

  var own = {
    job: 0, rgba: null, name: '', w: 0, h: 0, url: null, mask: null, count: 0, map: null, heat: null,
    task: null, touched: false, k: OWN_K_DEFAULT, ms: 0, ep: '', threads: 1, ranTask: null
  };

  function setOwnTask(task, byUser) {
    own.task = task;
    if (byUser) own.touched = true;
    mark($('own-task'), task.task);
  }

  async function readOwn(file) {
    if (!file || unetBusy) return;
    var job = ++own.job;
    note('own-status', '');
    if (file.size > OWN_MAX_BYTES) {
      $('own-status').textContent = 'This file is ' + L.fmtBytes(file.size) +
        '. Please use a smaller picture of the whole slide, such as a thumbnail of 1,000 to 4,000 pixels.';
      return;
    }
    progress('own-progress', 'Reading ' + file.name, null);
    var pic;
    try {
      pic = await decodeImage(file, false);
      if (!pic.w || !pic.h) throw new Error('empty image');
    } catch (err) {
      progress('own-progress', null);
      if (job === own.job) {
        $('own-status').textContent = 'Your browser cannot read ' + file.name +
          '. Save it as PNG or JPEG and try again. Safari reads TIFF; Chrome and Firefox do not.';
      }
      return;
    }
    var rgba, url;
    try {
      rgba = squareRgba(pic);
      url = await displayCopy(pic);
    } finally {
      pic.done();
    }
    if (job !== own.job) { if (url.indexOf('blob:') === 0) URL.revokeObjectURL(url); return; }
    if (own.url && own.url.indexOf('blob:') === 0) URL.revokeObjectURL(own.url);
    var tissue = L.tissueFromImage(rgba, SIDE);
    own.rgba = rgba;
    own.name = file.name;
    own.w = pic.w;
    own.h = pic.h;
    own.url = url;
    own.count = tissue.count;
    own.mask = tissue.count >= 16 ? tissue.mask : null;
    own.map = null;
    own.heat = null;
    $('own-viewer').hidden = false;
    ownStage.setImage(url, pic.w, pic.h, 'Your image: ' + file.name);
    renderOwn();
    runOwn();
  }

  async function runOwn() {
    if (!own.rgba || unetBusy) return;
    var job = ++own.job, task = own.task;
    own.map = null;
    renderOwn();
    setUnetBusy('own');
    $('own-status').textContent = '';
    try {
      var out = await runUnet(task.task, toTensor(own.rgba), unetListener('own-progress', 'your image'));
      if (job !== own.job) return;
      own.map = out.map;
      own.ms = out.ms;
      own.ep = out.ep;
      own.threads = out.threads;
      own.ranTask = task;
      var r = L.range(own.map, own.mask, 0.02, 0.98);
      own.heat = L.heatPixels(own.map, own.mask, r[0], r[1]);
      renderOwn();
    } catch (err) {
      if (job === own.job) $('own-status').textContent = 'The U\u2011Net could not run here (' + message(err) + ').';
    } finally {
      clearInterval(unetTimer);
      progress('own-progress', null);
      setUnetBusy(null);
    }
  }

  function renderOwn() {
    var cap = $('own-caption');
    if (!own.map) {
      ownStage.setHeat(null);
      ownStage.setBoxes(null);
      cap.textContent = '';
      return;
    }
    var mask = own.mask;
    if (!mask) { mask = new Uint8Array(GRID * GRID); mask.fill(1); }
    // Boxes like the drawn tiles, lowest score first so that the best spots are drawn on top.
    var cells = L.topCells(own.map, mask, own.k, OWN_GAP), boxes = cells.map(function (c) {
      var x = c % GRID, y = (c - x) / GRID;
      return { tile: c, x0: x / GRID, y0: y / GRID, x1: (x + 1) / GRID, y1: (y + 1) / GRID, v: 1 };
    }).reverse();
    own.spots = cells;
    ownStage.setHeat(own.heat);
    ownStage.setBoxes(boxes);
    var cover = own.mask
      ? 'The colors cover the parts that look like tissue (' + L.fmtInt(own.count) + ' of ' + L.fmtInt(GRID * GRID) + ' grid cells).'
      : 'No tissue was found on a white background, so the whole image was scored.';
    cap.textContent = 'White boxes: the ' + cells.length + ' highest-scoring spots on the map, kept a few cells apart so ' +
      'they do not overlap. This is where Ixtli would look first. ' +
      cover + ' The ' + taskShort(own.ranTask).toLowerCase() + ' U\u2011Net ran in ' + L.fmtMs(own.ms) + ' on ' +
      backendName(own.ep, own.threads) + '.';
    $('own-status').textContent = 'Done: ' + own.name + ', ' + L.fmtInt(own.w) + ' \u00d7 ' + L.fmtInt(own.h) + ' pixels.';
  }

  // ---- links, footer, address bar -----------------------------------------------------------

  function renderLinks() {
    function toLink(id, href, text) {
      var span = $(id), a = el('a', null, text);
      a.href = href;
      a.id = id;
      span.parentNode.replaceChild(a, span);
    }
    if (C.PAPER_URL) toLink('link-paper', C.PAPER_URL, 'Paper: MIDL 2027, under review');
    if (C.COLAB_URL) toLink('link-colab', C.COLAB_URL, 'Train it yourself: Colab notebook');
    $('link-code').href = $('link-code-2').href = C.CODE_URL;
    $('link-lab').href = C.LAB_URL;
    $('link-exp').href = C.EXPERIMENTS_URL;
  }

  function renderSources() {
    var ul = $('sources');
    ul.textContent = '';
    state.tasks.forEach(function (t) {
      var li = el('li');
      li.appendChild(el('b', null, t.title));
      li.appendChild(document.createTextNode(' (' + t.dataset + '). ' + t.source + '. License: ' + t.license + '.'));
      ul.appendChild(li);
    });
  }

  function renderOrigin() {
    var p = $('data-origin'), hf = /^(https:\/\/huggingface\.co\/datasets\/[^/]+\/[^/]+)/.exec(DATA.url);
    p.textContent = '';
    if (hf && !DATA.custom) {
      p.appendChild(document.createTextNode('Slides and models are downloaded from '));
      var a = el('a', null, hf[1].replace('https://', ''));
      a.href = hf[1];
      p.appendChild(a);
      p.appendChild(document.createTextNode('. '));
    } else {
      p.appendChild(document.createTextNode('Slides and models are downloaded from '));
      p.appendChild(el('code', null, DATA.url));
      p.appendChild(document.createTextNode(DATA.custom ? ', set with ?data=. ' : '. '));
    }
    if (DATA.rejected) {
      p.appendChild(document.createTextNode('The ?data= address was ignored: only this site, this computer and Hugging Face are allowed. '));
    }
    if (ORT_VERSION) p.appendChild(document.createTextNode('Models run with onnxruntime-web ' + ORT_VERSION + '.'));
  }

  function readHash() {
    var h = new URLSearchParams(location.hash.replace(/^#/, ''));
    return { task: h.get('task'), slide: h.get('slide'), k: Number(h.get('k')), rule: h.get('rule') };
  }

  function writeHash() {
    if (!state.keepHash || !state.slide || !window.history || !history.replaceState) return;
    var h = new URLSearchParams();
    h.set('task', state.task.task);
    h.set('slide', state.slide.short_id);
    h.set('k', String(state.k));
    h.set('rule', state.rule);
    history.replaceState(null, '', location.pathname + location.search + '#' + h.toString());
  }

  function applyHash(user) {
    var h = readHash(), task = findTask(h.task) || state.task || state.tasks[0];
    var slide = (h.slide && findSlide(task, h.slide)) || (task === state.task && state.slide) || task.slides[0];
    var changed = false;
    if (K_CHOICES.indexOf(h.k) >= 0 && h.k !== state.k) { state.k = h.k; changed = true; }
    if ((h.rule === 'sample' || h.rule === 'topk') && h.rule !== state.rule) { state.rule = h.rule; changed = true; }
    renderControls();
    if (state.entry && state.slide === slide && state.task === task) {
      if (changed) newDraw(false);
    } else {
      selectSlide(task, slide, { user: user });
    }
  }

  // ---- events -------------------------------------------------------------------------------

  function wire() {
    fill($('k-group'), K_CHOICES.map(function (k) { return { value: k, label: String(k), aria: k + ' tiles' }; }), state.k);
    fill($('rule-group'), RULES, state.rule);
    fill($('own-k'), K_CHOICES.map(function (k) { return { value: k, label: String(k), aria: k + ' spots' }; }), own.k);

    radios($('task-tabs'), function (v) {
      var t = findTask(v);
      if (t && t !== state.task) selectSlide(t, t.slides[0], { user: true });
    });
    radios($('slide-cards'), function (v) {
      var s = findSlide(state.task, v);
      if (s) selectSlide(state.task, s, { user: true });
    });
    radios($('k-group'), function (v) {
      var k = Number(v);
      if (k === state.k) return;
      state.k = k;
      state.keepHash = true;
      state.showAll = false;
      renderControls();
      writeHash();
      renderRefs();
      newDraw(false);
    });
    radios($('rule-group'), function (v) {
      if (v === state.rule) return;
      state.rule = v;
      state.keepHash = true;
      renderControls();
      writeHash();
      newDraw(false);
    });
    $('draw-again').addEventListener('click', function () { newDraw(true); });

    $('heat-toggle').addEventListener('change', function () { stage.setHeatOn(this.checked); });
    $('heat-opacity').addEventListener('input', function () { stage.setAlpha(Number(this.value) / 100); });
    $('own-heat-toggle').addEventListener('change', function () { ownStage.setHeatOn(this.checked); });
    $('own-heat-opacity').addEventListener('input', function () { ownStage.setAlpha(Number(this.value) / 100); });

    $('gallery-more').addEventListener('click', function () {
      state.showAll = !state.showAll;
      renderGallery();
    });
    $('gallery').addEventListener('pointerover', function (ev) {
      var li = ev.target.closest('.tile');
      if (li) stage.setHover(Number(li.dataset.tile));
    });
    $('gallery').addEventListener('pointerleave', function () { stage.setHover(pop.tile); });

    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') hidePop(); });
    document.addEventListener('click', function (ev) {
      if (pop.pinned && !ev.target.closest('#stage') && !ev.target.closest('#tile-pop')) hidePop();
    });

    $('unet-run').addEventListener('click', runSelector);

    radios($('own-task'), function (v) {
      var t = findTask(v);
      if (!t || unetBusy) return;
      var changed = t !== own.task;
      setOwnTask(t, true);
      if (changed && own.rgba) runOwn();
    });
    radios($('own-k'), function (v) {
      own.k = Number(v);
      mark($('own-k'), own.k);
      renderOwn();
    });
    var drop = $('own-drop'), input = $('own-file');
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      input.value = '';
      readOwn(f);
    });
    function hasFiles(ev) {
      return ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types || [], 'Files') >= 0;
    }
    ['dragenter', 'dragover'].forEach(function (name) {
      drop.addEventListener(name, function (ev) {
        if (!hasFiles(ev)) return;
        ev.preventDefault();
        if (!unetBusy) drop.classList.add('over');
      });
    });
    drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
    drop.addEventListener('drop', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      drop.classList.remove('over');
      readOwn(ev.dataTransfer.files[0]);
    });
    // A file dropped next to the zone must not make the browser leave the page.
    window.addEventListener('dragover', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });
    window.addEventListener('drop', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });

    window.addEventListener('hashchange', function () { if (state.tasks.length) applyHash(true); });
  }

  // ---- start --------------------------------------------------------------------------------

  function boot() {
    stage = window.IxtliStage.make($('stage'), { onPoint: onPoint, onResize: placePop });
    ownStage = window.IxtliStage.make($('own-stage'), { minBox: 8 });
    renderLinks();
    renderOrigin();
    wire();
    renderControls();
    loadManifest();
  }

  async function loadManifest() {
    var manifest;
    try {
      manifest = await fetchJson('manifest.json');
      if (!manifest.tasks || !manifest.tasks.length) throw new Error('the list of slides is empty');
    } catch (err) {
      $('slide-title').textContent = 'The demo slides could not be loaded';
      note('pick-error', 'The demo data could not be loaded (' + message(err) + '). Check your connection.', function () {
        note('pick-error', '');
        $('slide-title').textContent = 'Loading the demo slides';
        loadManifest();
      });
      return;
    }
    start(manifest);
  }

  function start(manifest) {
    state.tasks = manifest.tasks;
    renderSources();
    fill($('own-task'), state.tasks.map(function (t) { return { value: t.task, label: taskShort(t), aria: t.title }; }), '');
    state.keepHash = !!location.hash;
    applyHash(false);
  }

  // For tests and for the curious: the current state, read-only.
  window.IxtliTry = {
    result: function () {
      var r = state.result;
      if (!r) return null;
      return {
        task: r.e.task, slide: r.e.slide.short_id, k: r.d.k, rule: r.d.rule, seq: r.d.seq, map: r.d.map,
        probs: r.probs.slice(), weights: Array.prototype.slice.call(r.w), tiles: Array.prototype.slice.call(r.d.idx),
        ms: r.ms, ep: r.ep, worker: r.worker
      };
    },
    slide: function () {
      var e = state.entry;
      return e && { task: e.task, slide: e.slide.short_id, n: e.n, paper: e.meta && e.meta.paper, featMs: e.featMs,
        featBytes: e.featBytes, mapSource: e.mapSource, tilesOff: e.tilesOff || null, tileImages: e.tileUrl.size };
    },
    unet: function () {
      var u = state.entry && state.entry.unetRun;
      return u && { r: u.r, maxAbs: u.maxAbs, ms: u.ms, ep: u.ep, threads: u.threads,
        downloadMs: u.info && u.info.downloadMs, createMs: u.info && u.info.ms, bytes: u.info && u.info.bytes };
    },
    own: function () {
      return own.map && { task: own.ranTask.task, ms: own.ms, ep: own.ep, map: Array.prototype.slice.call(own.map),
        tissueCells: own.count, spots: (own.spots || []).slice() };
    },
    // The U-Net score of every tile of the current slide, in tile order.
    scores: function () {
      var e = state.entry;
      return e && e.scores ? Array.prototype.slice.call(e.scores) : null;
    },
    heads: function () {
      var out = {};
      models.forEach(function (m, task) { if (m.headInfo) out[task] = { createMs: m.headInfo.ms, ep: m.headInfo.ep }; });
      return out;
    },
    // Where the tile of a given attention rank (1 = highest) sits on screen, in client pixels.
    boxCenter: function (rank) {
      var r = state.result;
      if (!r || r.d !== state.draw || !(rank >= 1 && rank <= r.order.length)) return null;
      var b = findBox(r.d.idx[r.order[rank - 1]]);
      if (!b) return null;
      var c = stage.center(b), box = $('stage').getBoundingClientRect();
      return { x: box.left + c.x, y: box.top + c.y, tile: b.tile };
    }
  };

  boot();
})();
