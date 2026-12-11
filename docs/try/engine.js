/* onnxruntime-web for the Try page. The same file runs in a Web Worker, where the page sends it
   messages so that the U-Net never blocks the page, or, if a worker cannot start, in the page
   itself, which then calls self.IxtliEngine directly. */
(function (scope) {
  'use strict';

  var IS_WORKER = typeof WorkerGlobalScope !== 'undefined' && scope instanceof WorkerGlobalScope;
  var sessions = Object.create(null);
  var ready = null;
  var gpu = null;

  function init(cfg) {
    if (!ready) ready = start(cfg);
    return ready;
  }

  async function start(cfg) {
    if (typeof scope.ort === 'undefined') {
      if (!IS_WORKER) throw new Error('onnxruntime-web is not loaded');
      importScripts(cfg.ortUrl);
    }
    var ort = scope.ort;
    ort.env.wasm.wasmPaths = cfg.wasmPaths;
    // Several threads need cross-origin isolation, which GitHub Pages does not give: one thread there.
    ort.env.wasm.numThreads = scope.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    ort.env.logLevel = 'error';
    return { worker: IS_WORKER, threads: ort.env.wasm.numThreads };
  }

  function hasWebGPU() {
    if (!gpu) {
      gpu = (async function () {
        if (!scope.navigator || !navigator.gpu) return false;
        try { return !!(await navigator.gpu.requestAdapter()); } catch (e) { return false; }
      })();
    }
    return gpu;
  }

  // Starts a session on the first execution provider of `eps` that works ('webgpu', 'wasm').
  async function create(key, bytes, eps) {
    await ready;
    if (sessions[key]) return describe(key);
    var errors = [];
    for (var i = 0; i < eps.length; i++) {
      var ep = eps[i];
      if (ep === 'webgpu' && !(await hasWebGPU())) { errors.push('webgpu: no adapter'); continue; }
      try {
        var t0 = performance.now();
        var session = await scope.ort.InferenceSession.create(new Uint8Array(bytes), {
          executionProviders: [ep], logSeverityLevel: 3
        });
        sessions[key] = { session: session, ep: ep, ms: performance.now() - t0 };
        return describe(key);
      } catch (e) {
        errors.push(ep + ': ' + ((e && e.message) || e));
      }
    }
    throw new Error('The model could not start (' + errors.join('; ') + ')');
  }

  function describe(key) {
    var s = sessions[key];
    return { key: key, ep: s.ep, ms: s.ms, threads: scope.ort.env.wasm.numThreads };
  }

  async function run(key, feeds) {
    var s = sessions[key];
    if (!s) throw new Error('No session for ' + key);
    var inputs = {};
    Object.keys(feeds).forEach(function (name) {
      inputs[name] = new scope.ort.Tensor('float32', feeds[name].data, feeds[name].dims);
    });
    var t0 = performance.now();
    var out = await s.session.run(inputs);
    var ms = performance.now() - t0;
    var outputs = {};
    Object.keys(out).forEach(function (name) {
      // A copy, so that the result owns its buffer and can be transferred to the page.
      outputs[name] = { data: out[name].data.slice(), dims: out[name].dims.slice() };
      if (typeof out[name].dispose === 'function') out[name].dispose();
    });
    return { outputs: outputs, ms: ms, ep: s.ep, threads: scope.ort.env.wasm.numThreads };
  }

  async function release(key) {
    var s = sessions[key];
    if (!s) return false;
    delete sessions[key];
    await s.session.release();
    return true;
  }

  function transferables(result) {
    var list = [];
    if (result && result.outputs) {
      Object.keys(result.outputs).forEach(function (name) {
        var buf = result.outputs[name].data.buffer;
        if (list.indexOf(buf) < 0) list.push(buf);
      });
    }
    return list;
  }

  var api = { init: init, create: create, run: run, release: release };
  scope.IxtliEngine = api;

  if (IS_WORKER) {
    scope.onmessage = function (e) {
      var m = e.data;
      Promise.resolve()
        .then(function () { return api[m.op].apply(null, m.args || []); })
        .then(function (result) {
          scope.postMessage({ id: m.id, ok: true, result: result }, transferables(result));
        }, function (err) {
          scope.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
        });
    };
  }
})(self);
