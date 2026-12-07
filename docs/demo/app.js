/* Ixtli demo. Classic script, no modules, no fetch, no storage, so the page also runs in a
   sandboxed origin. Data comes from demo/data/timings.js and demo/data/pipeline.js. */
(function () {
  'use strict';

  var T = window.IXTLI_DEMO_TIMINGS;
  var P = window.IXTLI_DEMO_PIPELINE;
  var D = T.dataset;
  var SVGNS = 'http://www.w3.org/2000/svg';
  var STAGE_KEYS = ['open', 'thumbnail', 'lowres', 'selector', 'tile_read', 'encoder', 'aggregator'];

  // Stage colours: open slide and aggregator share the neutral "other" colour.
  var STAGE_COLOR = {
    open: 'other', thumbnail: 'thumbnail', lowres: 'lowres', selector: 'selector',
    tile_read: 'tile_read', encoder: 'encoder', aggregator: 'other'
  };
  var LEGEND = [
    ['thumbnail', 'Thumbnail'], ['lowres', '1.25x view'], ['selector', 'Selector'],
    ['tile_read', 'Tile reading'], ['encoder', 'Encoder'], ['other', 'Open, aggregator']
  ];

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    }
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
  function num(x, digits) {
    return x.toLocaleString('en-US', { maximumFractionDigits: digits === undefined ? 3 : digits });
  }
  function seconds(x) {
    // As printed in the paper: three significant digits below 100 s, integers above.
    if (x >= 100) return num(Math.round(x), 0) + ' s';
    return x.toPrecision(3) + ' s';
  }
  function humanDuration(t) {
    if (t < 60) return seconds(t);
    if (t < 3600) return Math.floor(t / 60) + ' min ' + Math.round(t % 60) + ' s';
    var h = Math.floor(t / 3600), m = Math.round((t % 3600) / 60);
    if (m === 60) { h += 1; m = 0; }
    return h + ' h ' + m + ' min';
  }
  function duration(x) {
    if (x < 0.1) return Math.max(1, Math.round(x * 1000)) + ' ms';
    return state.device === 'cpu' ? humanDuration(x) : seconds(x);
  }
  function hms(t) {
    t = Math.floor(t);
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function megabytes(key) {
    var x = D.mb[key];
    return (x >= 100 ? num(Math.round(x), 0) : x.toPrecision(3)) + ' MB';
  }
  function pct(p) { return (p * 100).toFixed(1) + '%'; }
  function parseHash() {
    var out = {};
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      out[decodeURIComponent(p[0])] = p.length > 1 ? decodeURIComponent(p[1]) : '1';
    });
    return out;
  }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function hexRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function setClass(node, name, on) { if (node.classList.contains(name) !== on) node.classList.toggle(name, on); }

  // ---------- race ----------
  // The clock follows Ixtli and stops when it has classified the slide; the other methods
  // keep running, each with its own counter, until their own time.
  var state = { device: 'gpu', t: 0, running: false, last: null, pinned: null, hover: null };

  function methods() { return D.times[state.device].methods; }
  function ixtliEnd() { return methods().ixtli256.total; }
  function raceEnd() {
    var m = methods(), end = 0;
    for (var k in m) end = Math.max(end, m[k].total);
    return end;
  }
  function running(t) {
    // A counter that is still running: tenths of a second on the GPU, h:mm:ss on the CPU.
    if (state.device === 'cpu') return hms(t);
    return t < 60 ? t.toFixed(1) + ' s' : Math.floor(t / 60) + ' min ' + Math.floor(t % 60) + ' s';
  }

  function buildControls() {
    var seg = $('race-device');
    Object.keys(T.devices).forEach(function (k) {
      var b = el('button', { type: 'button', role: 'radio', 'data-device': k, title: T.devices[k].description }, T.devices[k].label);
      b.addEventListener('click', function () { state.device = k; resetRace(); });
      seg.appendChild(b);
    });
    $('race-start').addEventListener('click', function () {
      if (state.running) { state.running = false; updateButtons(); return; }
      if (state.t >= raceEnd()) state.t = 0;
      if (state.t === 0) state.pinned = null;
      state.running = true; state.last = null;
      updateButtons();
      requestAnimationFrame(tick);
    });
    $('race-end').addEventListener('click', function () {
      state.running = false; state.t = raceEnd(); paint(); updateButtons();
    });
    $('race-reset').addEventListener('click', function () { state.pinned = null; resetRace(); });
  }

  function updateButtons() {
    var done = state.t >= raceEnd();
    $('race-start').textContent = state.running ? 'Pause' : (done ? 'Replay' : (state.t > 0 ? 'Resume' : 'Start'));
    $('race-end').disabled = done;
    var btns = $('race-device').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-checked', btns[i].getAttribute('data-device') === state.device ? 'true' : 'false');
    }
  }

  function buildLanes() {
    var box = $('race-lanes');
    box.textContent = '';
    var used = {};
    var mbMax = 0;
    T.methods.forEach(function (m) { if (D.mb[m.key]) mbMax = Math.max(mbMax, D.mb[m.key]); });
    T.methods.forEach(function (m) {
      var v = methods()[m.key];
      var lane = el('div', { class: 'lane' + (m.ours ? ' ours' : '') + (v ? '' : ' na'), 'data-method': m.key });
      lane.appendChild(el('div', { class: 'lane-name' }, m.label));
      var bars = el('div', { class: 'bars' });
      var track = el('div', { class: 'track', role: 'img' });
      var segs = el('div', { class: 'segs' });
      if (v && v.stages) {
        var sum = 0;
        STAGE_KEYS.forEach(function (k) { sum += v.stages[k] || 0; });
        STAGE_KEYS.forEach(function (k) {
          var x = v.stages[k] || 0;
          if (x / sum < 0.004) return;           // sub-pixel stages: in the table, not on the bar
          var s = el('div', { class: 'seg', 'data-stage': k });
          s.style.flex = (x / sum) + ' 1 0';
          s.style.background = 'var(--st-' + STAGE_COLOR[k] + ')';
          used[STAGE_COLOR[k]] = true;
          segs.appendChild(s);
        });
      }
      track.setAttribute('aria-label', m.label + ': ' + (v ? duration(v.total) + ' per slide' : 'not measured'));
      track.appendChild(segs);
      track.appendChild(el('div', { class: 'cover' }));
      bars.appendChild(track);
      var mb = el('div', { class: 'mb', role: 'img', 'aria-label': m.label + ': ' + megabytes(m.key) + ' read per slide' });
      var bar = el('i');
      bar.style.width = 'calc((100% - 64px) * ' + (D.mb[m.key] / mbMax).toFixed(4) + ')';
      mb.appendChild(bar);
      mb.appendChild(el('span', { class: 'mb-val' }, megabytes(m.key)));
      bars.appendChild(mb);
      lane.appendChild(bars);
      lane.appendChild(el('div', { class: 'lane-status' }));
      var au = el('div', { class: 'lane-auroc' });
      au.appendChild(el('span', { class: 'k' }, 'AUROC '));
      au.appendChild(el('span', { class: 'v' }, D.auroc[m.key].toFixed(3)));
      lane.appendChild(au);
      box.appendChild(lane);
    });
    var legend = $('race-legend');
    legend.textContent = '';
    LEGEND.forEach(function (l) {
      if (!used[l[0]]) return;
      var s = el('span');
      var sw = el('i'); sw.style.background = 'var(--st-' + l[0] + ')';
      s.appendChild(sw); s.appendChild(document.createTextNode(l[1]));
      legend.appendChild(s);
    });
    var k = el('span', { class: 'k-mb' }); k.appendChild(el('i')); k.appendChild(document.createTextNode('MB read'));
    legend.appendChild(k);
  }

  function paint() {
    var lanes = $('race-lanes').children;
    for (var i = 0; i < lanes.length; i++) {
      var lane = lanes[i], v = methods()[T.methods[i].key], status = lane.querySelector('.lane-status');
      if (!v) { status.textContent = 'not measured'; continue; }
      var p = Math.min(1, state.t / v.total);
      lane.querySelector('.cover').style.width = ((1 - p) * 100) + '%';
      var done = p >= 1;
      lane.classList.toggle('done', done);
      var text = done ? duration(v.total) : (state.t > 0 ? running(state.t) : '');
      if (status.textContent !== text) status.textContent = text;
    }
    var stopped = state.t >= ixtliEnd();
    $('race-clock').textContent = stopped ? duration(ixtliEnd()) : running(state.t);
    setClass($('race-clock'), 'stopped', stopped);
    paintPipeline(state.t);
  }

  function tick(ts) {
    if (!state.running) return;
    if (state.last !== null) state.t += (ts - state.last) / 1000 * T.devices[state.device].speed;
    state.last = ts;
    if (state.t >= raceEnd()) { state.t = raceEnd(); state.running = false; }
    paint(); updateButtons();
    if (state.running) requestAnimationFrame(tick);
  }

  function resetRace() {
    state.running = false; state.t = 0; state.last = null;
    var dev = T.devices[state.device];
    $('race-scale').textContent = dev.speed === 1 ? 'real time' : dev.speed + '× faster';
    buildLanes(); buildTimeline(); buildSteps(); last = {};
    paint(); updateButtons();
  }

  function renderTable() {
    var t = el('table');
    var head = el('tr');
    ['', 'GPU', 'CPU', 'MB', 'AUROC'].forEach(function (h) { head.appendChild(el('th', { scope: 'col' }, h)); });
    t.appendChild(head);
    T.methods.forEach(function (m) {
      var tr = el('tr');
      var g = D.times.gpu.methods[m.key], c = D.times.cpu.methods[m.key];
      tr.appendChild(el('th', { scope: 'row' }, m.label));
      tr.appendChild(el('td', null, g ? seconds(g.total) : '–'));
      tr.appendChild(el('td', null, c ? (c.total >= 100 ? num(c.total, 0) + ' s' : seconds(c.total)) : '–'));
      tr.appendChild(el('td', null, megabytes(m.key).replace(' MB', '')));
      tr.appendChild(el('td', null, D.auroc[m.key].toFixed(3)));
      t.appendChild(tr);
    });
    $('race-table').textContent = '';
    $('race-table').appendChild(t);
    $('race-sources').textContent = [
      'GPU: ' + T.devices.gpu.description + '. CPU: ' + T.devices.cpu.description + '.',
      D.times.gpu.source, D.times.cpu.source, D.mb_source, D.auroc_source,
      'Methods that take a budget use 256 tiles.',
      'Top panel: slide ' + P.slide_id + ' (TCGA, fold-' + P.run.fold + ' test split) with the fold-' + P.run.fold +
        ' model of the paper, one draw at temperature ' + P.run.temperature + '. It follows Ixtli’s median stage times, not this slide’s own, and reads and encodes in batches of ' +
        P.batch + ' tiles as the benchmark does. Steps of a few milliseconds are drawn slower so they can be seen.'
    ].join(' ');
  }

  // ---------- pipeline: Ixtli on one slide ----------
  var TM = {};
  var pipe = {};
  var last = {};
  var FEAT = (function () {
    var bin = atob(P.features.int8_base64), n = bin.length, out = new Float32Array(n);
    for (var i = 0; i < n; i++) { var b = bin.charCodeAt(i); out[i] = (b > 127 ? b - 256 : b) * P.features.scale; }
    return out;
  })();
  var DIM = P.features.dim;
  var NB = Math.ceil(P.k / P.batch);
  var AMAX = Math.max.apply(null, P.attention);
  var TOP_ATT = P.attention.indexOf(AMAX);

  function buildTimeline() {
    // Ixtli's stage medians on the chosen hardware; reading and encoding alternate per batch.
    var st = methods().ixtli256.stages;
    TM.thumbStart = st.open;
    TM.thumbEnd = TM.thumbStart + st.thumbnail;
    TM.selEnd = TM.thumbEnd + st.selector;
    var R = st.tile_read / NB, E = st.encoder / NB;
    TM.batches = [];
    for (var b = 0; b < NB; b++) {
      var s = TM.selEnd + b * (R + E);
      TM.batches.push({ start: s, read: s + R, end: s + R + E });
    }
    TM.encEnd = TM.selEnd + NB * (R + E);
    TM.total = methods().ixtli256.total;
    TM.st = st;
  }

  function buildSteps() {
    var ol = $('pipe-steps');
    ol.textContent = '';
    var st = TM.st;
    pipe.steps = [
      ['Select', TM.selEnd], ['Read + encode', st.tile_read + st.encoder], ['Classify', st.aggregator], ['Result', TM.total]
    ].map(function (s) {
      var li = el('li', { class: 'step' });
      var top = el('div', { class: 'step-top' });
      top.appendChild(el('span', { class: 'step-name' }, s[0]));
      top.appendChild(el('span', { class: 'step-time' }, duration(s[1])));
      li.appendChild(top);
      var bar = el('div', { class: 'step-bar' }); var fill = el('i'); bar.appendChild(fill);
      li.appendChild(bar);
      ol.appendChild(li);
      return { li: li, fill: fill };
    });
  }

  function spriteStyle(node, i) {
    var cols = P.tiles.columns, j = i % P.batch;
    node.style.backgroundImage = 'url("' + P.tiles.sprites[Math.floor(i / P.batch)] + '")';
    node.style.backgroundSize = (cols * 100) + '% ' + (cols * 100) + '%';
    node.style.backgroundPosition = ((j % cols) * 100 / (cols - 1)) + '% ' + (Math.floor(j / cols) * 100 / (cols - 1)) + '%';
  }

  function buildPipeline() {
    // 1. the slide, its score map and the drawn tiles
    var stage = $('pipe-stage');
    stage.textContent = '';
    stage.style.aspectRatio = P.thumbnail.width + ' / ' + P.thumbnail.height;
    stage.appendChild(el('img', { class: 'base', src: P.thumbnail.src, alt: '', 'aria-hidden': 'true' }));
    pipe.full = el('img', { class: 'full', src: P.thumbnail.src, alt: 'Thumbnail of TCGA slide ' + P.slide_id });
    stage.appendChild(pipe.full);
    pipe.heat = el('img', { class: 'heat', src: P.score_map, alt: 'Ixtli score map' });
    stage.appendChild(pipe.heat);
    var H = 1000 * P.thumbnail.height / P.thumbnail.width;
    pipe.H = H;
    var s = svg('svg', { viewBox: '0 0 1000 ' + H.toFixed(1), preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    pipe.boxes = svg('g', { class: 'boxes' });
    // A tile is about 2 px wide here, so each drawn tile is a dot at its centre; with
    // attention, the dot's area is proportional to the tile's weight.
    pipe.dots = P.boxes.map(function (b, i) {
      var c = svg('circle', { cx: ((b[0] + b[2]) / 2 * 1000).toFixed(2), cy: ((b[1] + b[3]) / 2 * H).toFixed(2), r: 5 });
      c.style.setProperty('--d', ((P.score_rank[i] - 1) * 2) + 'ms');     // highest score appears first
      c.style.setProperty('--r', (2 + 15 * Math.sqrt(P.attention[i] / AMAX)).toFixed(2) + 'px');
      pipe.boxes.appendChild(c);
      return c;
    });
    s.appendChild(pipe.boxes);
    pipe.ring = svg('g', { class: 'ring', transform: 'translate(-100 -100)' });
    pipe.ring.appendChild(svg('circle', { class: 'o', r: 15 }));
    pipe.ring.appendChild(svg('circle', { class: 'i', r: 15 }));
    s.appendChild(pipe.ring);
    stage.appendChild(s);

    // 2. the tiles, in the order they are read, and their features
    var mosaic = $('pipe-mosaic');
    mosaic.textContent = '';
    pipe.cells = P.boxes.map(function (b, i) {
      var c = el('button', { type: 'button', class: 'cell', 'aria-label': 'Tile ' + (i + 1) });
      spriteStyle(c, i);
      c.addEventListener('pointerenter', function () { state.hover = i; repaint(); });
      c.addEventListener('pointerleave', function () { state.hover = null; repaint(); });
      c.addEventListener('click', function () { state.pinned = state.pinned === i ? null : i; repaint(); });
      mosaic.appendChild(c);
      return c;
    });
    pipe.frame = el('div', { class: 'batch-frame' });
    mosaic.appendChild(pipe.frame);
    pipe.matrix = $('pipe-matrix');

    // 3. one tile and its feature, then the prediction
    var tile = $('pipe-tile');
    tile.textContent = '';
    pipe.tilePic = el('div', { class: 'tile-pic', role: 'img' });
    pipe.vec = el('canvas', { class: 'vec', width: 1, height: 1, role: 'img' });
    var right = el('div', { class: 'tile-vec' });
    right.appendChild(pipe.vec);
    right.appendChild(scaleKey());
    tile.appendChild(pipe.tilePic);
    tile.appendChild(right);
    pipe.tileNote = el('p', { class: 'meta tile-note' });
    tile.appendChild(pipe.tileNote);

    var box = $('pipe-class');
    box.textContent = '';
    pipe.probs = P.classes.map(function (c, i) {
      var row = el('div', { class: 'prob-row' });
      row.appendChild(el('span', null, c));
      var bar = el('div', { class: 'prob-bar' }); var fill = el('i'); bar.appendChild(fill);
      row.appendChild(bar);
      var v = el('span', { class: 'pv' });
      row.appendChild(v);
      box.appendChild(row);
      return { fill: fill, v: v };
    });
    pipe.verdict = el('p', { class: 'verdict', 'aria-live': 'polite' });
    box.appendChild(pipe.verdict);
  }

  function scaleKey() {
    var k = el('div', { class: 'scale-key' });
    k.appendChild(el('span', null, '−'));
    k.appendChild(el('i'));
    k.appendChild(el('i', { class: 'pos' }));
    k.appendChild(el('span', null, '+'));
    return k;
  }

  // Colours of the feature maps: diverging, clipped at +-2.5.
  var colors = null, matrixImage = null;
  function readColors() {
    colors = { neg: hexRgb(cssVar('--div-neg')), mid: hexRgb(cssVar('--div-mid')), pos: hexRgb(cssVar('--div-pos')), empty: hexRgb(cssVar('--track')) };
    matrixImage = null;
  }
  function colorOf(v, out, o) {
    var t = Math.min(1, Math.abs(v) / 2.5), a = colors.mid, b = v < 0 ? colors.neg : colors.pos;
    out[o] = a[0] + (b[0] - a[0]) * t; out[o + 1] = a[1] + (b[1] - a[1]) * t; out[o + 2] = a[2] + (b[2] - a[2]) * t; out[o + 3] = 255;
  }
  function drawMatrix(rows) {
    var ctx = pipe.matrix.getContext('2d');
    if (!matrixImage) {
      matrixImage = ctx.createImageData(DIM, P.k);
      for (var i = 0; i < P.k * DIM; i++) colorOf(FEAT[i], matrixImage.data, i * 4);
    }
    var e = colors.empty;
    ctx.fillStyle = 'rgb(' + e[0] + ',' + e[1] + ',' + e[2] + ')';
    ctx.fillRect(0, 0, DIM, P.k);
    if (rows > 0) ctx.putImageData(matrixImage, 0, 0, 0, 0, DIM, rows);
  }
  function drawVector(i, visible) {
    var cols = 32, rows = DIM / cols, cell = 6, dpr = window.devicePixelRatio || 1;
    var c = pipe.vec;
    if (c.width !== Math.round(cols * cell * dpr)) {
      c.width = Math.round(cols * cell * dpr); c.height = Math.round(rows * cell * dpr);
    }
    var ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var px = [0, 0, 0, 0], e = colors.empty;
    for (var j = 0; j < DIM; j++) {
      if (i === null || j >= visible) ctx.fillStyle = 'rgb(' + e[0] + ',' + e[1] + ',' + e[2] + ')';
      else { colorOf(FEAT[i * DIM + j], px, 0); ctx.fillStyle = 'rgb(' + Math.round(px[0]) + ',' + Math.round(px[1]) + ',' + Math.round(px[2]) + ')'; }
      ctx.fillRect((j % cols) * cell, Math.floor(j / cols) * cell, cell, cell);
    }
  }

  function readCount(p) {
    var n = 0;
    TM.batches.forEach(function (b, i) {
      if (p >= b.read) n = (i + 1) * P.batch;
      else if (p >= b.start) n = i * P.batch + Math.floor(P.batch * (p - b.start) / (b.read - b.start));
    });
    return Math.min(P.k, n);
  }
  function encodeCount(p) {
    var n = 0;
    TM.batches.forEach(function (b, i) {
      if (p >= b.end) n = (i + 1) * P.batch;
      else if (p >= b.read) n = i * P.batch + Math.floor(P.batch * (p - b.read) / (b.end - b.read));
    });
    return Math.min(P.k, n);
  }
  function bestInBatch(b, upto) {
    // The tile of best selector score among the tiles of batch b read so far, or null.
    var best = null, end = Math.min(P.k, (b + 1) * P.batch, upto === undefined ? P.k : upto);
    for (var i = b * P.batch; i < end; i++) if (best === null || P.score_rank[i] < P.score_rank[best]) best = i;
    return best;
  }

  function repaint() { paintPipeline(state.t, true); }

  function paintPipeline(p, force) {
    if (!pipe.steps) return;
    if (force) last.detail = undefined;
    var started = p > 0;
    var prog = [
      clamp01(p / TM.selEnd),
      clamp01((p - TM.selEnd) / (TM.encEnd - TM.selEnd)),
      clamp01((p - TM.encEnd) / (TM.total - TM.encEnd)),
      p >= TM.total ? 1 : 0
    ];
    var active = -1;
    for (var s = 0; s < prog.length; s++) if (prog[s] < 1) { active = s; break; }
    pipe.steps.forEach(function (st, i) {
      st.fill.style.width = (prog[i] * 100) + '%';
      setClass(st.li, 'done', prog[i] >= 1);
      setClass(st.li, 'active', started && i === active);
    });

    // 1. slide
    var q = clamp01((p - TM.thumbStart) / TM.st.thumbnail);
    pipe.full.style.clipPath = 'inset(0 0 ' + ((1 - q) * 100).toFixed(2) + '% 0)';
    var attend = p >= TM.encEnd;
    setClass(pipe.heat, 'on', p >= TM.thumbEnd);
    setClass(pipe.heat, 'faded', attend);
    setClass(pipe.boxes, 'drawn', p >= TM.selEnd);
    setClass(pipe.boxes, 'attend', attend);
    var nRead = p < TM.selEnd ? 0 : readCount(p);
    var nEnc = encodeCount(p);
    if (last.nRead !== nRead) {
      for (var i = 0; i < P.k; i++) {
        setClass(pipe.dots[i], 'read', i < nRead);
        setClass(pipe.cells[i], 'in', i < nRead);
      }
      last.nRead = nRead;
    }
    var count = !started ? num(P.n_tiles, 0) + ' tiles' : (p < TM.selEnd ? '' : (attend ? 'dot size: attention' : P.k + ' of ' + num(P.n_tiles, 0) + ' tiles'));
    if (last.count !== count) { $('pipe-count').textContent = count; last.count = count; }

    // 2. batches and features
    var cb = -1;
    TM.batches.forEach(function (b, i) { if (p >= b.start && p < b.end) cb = i; });
    setClass(pipe.frame, 'on', cb >= 0);
    if (cb >= 0) pipe.frame.style.top = (cb * 100 / NB) + '%';
    pipe.frame.style.height = (100 / NB) + '%';
    if (last.nEnc !== nEnc || !matrixImage) { drawMatrix(nEnc); last.nEnc = nEnc; }

    // 3. the tile shown: the one pointed at, else the best of the current batch, else the
    // tile of highest attention once the slide is classified
    var t = state.pinned !== null ? state.pinned : (state.hover !== null ? state.hover : null);
    var reveal = 1;
    if (t === null) {
      if (attend) t = TOP_ATT;
      else if (cb >= 0) {
        var b = TM.batches[cb];
        t = bestInBatch(cb, nRead);
        reveal = p < b.read ? 0 : clamp01((p - b.read) / (b.end - b.read));
        if (t === null && cb > 0) { t = bestInBatch(cb - 1); reveal = 1; }   // until the batch's first tile arrives
      }
    } else if (t >= nEnc) reveal = 0;
    var visible = t === null ? 0 : Math.round(reveal * DIM);
    var key = t + ':' + visible + ':' + attend + ':' + (t !== null && t < nRead);
    if (last.detail !== key) {
      setClass(pipe.tilePic, 'empty', t === null || t >= nRead);
      if (t !== null && t < nRead) spriteStyle(pipe.tilePic, t); else pipe.tilePic.style.backgroundImage = 'none';
      drawVector(t, visible);
      pipe.tilePic.setAttribute('aria-label', t === null ? 'No tile yet' : 'Tile ' + (t + 1) + ' at 20x');
      pipe.vec.setAttribute('aria-label', t === null ? 'No feature yet' : 'CONCH v1.5 feature of tile ' + (t + 1) + ', ' + DIM + ' values');
      pipe.tileNote.textContent = t === null ? '' : (attend ? 'attention ' + (P.attention[t] * 100).toFixed(2) + '%' : '#' + P.score_rank[t] + ' by score');
      if (t === null) pipe.ring.setAttribute('transform', 'translate(-100 -100)');
      else {
        var bx = P.boxes[t];
        pipe.ring.setAttribute('transform', 'translate(' + ((bx[0] + bx[2]) / 2 * 1000).toFixed(1) + ' ' + ((bx[1] + bx[3]) / 2 * pipe.H).toFixed(1) + ')');
      }
      pipe.cells.forEach(function (c, i) { c.setAttribute('aria-pressed', i === t ? 'true' : 'false'); });
      last.detail = key;
    }

    // 4. prediction
    var res = p >= TM.total;
    if (last.res !== res) {
      pipe.probs.forEach(function (r, i) {
        r.fill.style.width = res ? (P.probabilities[i] * 100) + '%' : '0';
        r.v.textContent = res ? pct(P.probabilities[i]) : '';
      });
      var best = P.probabilities.indexOf(Math.max.apply(null, P.probabilities));
      pipe.verdict.textContent = res ? (best === P.label ? '✓ ' : '✗ ') + P.classes[best] + ', true label ' + P.classes[P.label] : '';
      setClass(pipe.verdict, 'right', res && best === P.label);
      setClass(pipe.verdict, 'wrong', res && best !== P.label);
      last.res = res;
    }
  }

  // ---------- start ----------
  var h = parseHash();
  if (h.device && T.devices[h.device]) state.device = h.device;
  readColors();
  buildControls();
  buildPipeline();
  resetRace();
  renderTable();
  if (h.end) { state.t = raceEnd(); paint(); updateButtons(); }
  else if (h.t) { state.t = Math.min(raceEnd(), Math.max(0, Number(h.t) || 0)); paint(); updateButtons(); }
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var redraw = function () { readColors(); last = {}; paint(); };
    if (mq.addEventListener) mq.addEventListener('change', redraw); else if (mq.addListener) mq.addListener(redraw);
  }
})();
