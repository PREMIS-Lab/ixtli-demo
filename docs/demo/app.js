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
    ['thumbnail', 'Thumbnail (1024 px)'], ['lowres', '1.25x view'], ['selector', 'Selector'],
    ['tile_read', 'Tile reading'], ['encoder', 'Encoder (CONCH v1.5)'],
    ['other', 'Open slide and aggregator'], ['total', 'Total only (no stage split)']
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
  function short(x) { return x < 0.1 ? Math.round(x * 1000) + ' ms' : seconds(x); }
  function megabytes(key) {
    var x = D.mb[key];
    if (x === null || x === undefined) return '';
    if (D.mb_estimated && D.mb_estimated[key]) return '≈ ' + Math.round(x) + ' MB';
    return (x >= 100 ? num(Math.round(x), 0) : x.toPrecision(3)) + ' MB';
  }
  function hms(t) {
    t = Math.floor(t);
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function humanDuration(t) {
    if (t < 60) return seconds(t);
    if (t < 3600) return Math.floor(t / 60) + ' min ' + Math.round(t % 60) + ' s';
    var h = Math.floor(t / 3600), m = Math.round((t % 3600) / 60);
    if (m === 60) { h += 1; m = 0; }
    return h + ' h ' + m + ' min';
  }
  function ratio(r) { return (r >= 100 ? num(Math.round(r), 0) : r.toFixed(1)) + 'x'; }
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
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function hexRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mix(a, b, t) {
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' + Math.round(a[1] + (b[1] - a[1]) * t) + ',' + Math.round(a[2] + (b[2] - a[2]) * t) + ')';
  }

  // ---------- race ----------
  var state = { device: 'gpu', t: 0, running: false, last: null, pinned: null };

  function lanesData() {
    var src = D.times[state.device].methods;
    var full = src.full ? src.full.total : null;
    return T.methods.map(function (m) {
      var v = src[m.key];
      return { method: m, total: v ? v.total : null, stages: v && v.stages ? v.stages : null, full: full };
    });
  }
  function maxTotal() {
    return lanesData().reduce(function (a, l) { return l.total ? Math.max(a, l.total) : a; }, 0);
  }

  function buildControls() {
    var seg = $('race-device');
    Object.keys(T.devices).forEach(function (k) {
      var b = el('button', { type: 'button', role: 'radio', 'data-device': k }, T.devices[k].label);
      b.addEventListener('click', function () { state.device = k; resetRace(); });
      seg.appendChild(b);
    });
    $('race-start').addEventListener('click', function () {
      if (state.running) { state.running = false; updateButtons(); return; }
      if (state.t >= maxTotal()) state.t = 0;
      if (state.t === 0) state.pinned = null;
      state.running = true; state.last = null;
      updateButtons();
      requestAnimationFrame(tick);
    });
    $('race-end').addEventListener('click', function () {
      state.running = false; state.t = maxTotal(); paint(); updateButtons();
    });
    $('race-reset').addEventListener('click', function () { state.pinned = null; resetRace(); });
  }

  function renderLegend(used) {
    var legend = $('race-legend');
    legend.textContent = '';
    LEGEND.forEach(function (l) {
      if (!used[l[0]]) return;
      var s = el('span');
      var sw = el('i'); sw.style.background = 'var(--st-' + l[0] + ')';
      s.appendChild(sw); s.appendChild(document.createTextNode(l[1]));
      legend.appendChild(s);
    });
    var mb = el('span', { class: 'k-mb' });
    mb.appendChild(el('i'));
    mb.appendChild(document.createTextNode('Data read per slide (MB, same scale for all)'));
    legend.appendChild(mb);
  }

  function updateButtons() {
    var done = state.t >= maxTotal();
    $('race-start').textContent = state.running ? 'Pause' : (state.t > 0 && !done ? 'Resume' : (done && state.t > 0 ? 'Replay' : 'Start'));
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
    lanesData().forEach(function (l) {
      var key = l.method.key;
      var lane = el('div', { class: 'lane' + (l.method.ours ? ' ours' : '') + (l.total ? '' : ' na'), 'data-method': key });
      var name = el('div', { class: 'lane-name' }, l.method.label);

      var bars = el('div', { class: 'bars' });
      var track = el('div', { class: 'track', role: 'img' });
      var segs = el('div', { class: 'segs' });
      if (l.total) {
        if (l.stages) {
          var sum = 0;
          STAGE_KEYS.forEach(function (k) { sum += l.stages[k] || 0; });
          STAGE_KEYS.forEach(function (k) {
            var v = l.stages[k] || 0;
            if (v / sum < 0.004) return;           // sub-pixel stages: in the table, not on the bar
            var s = el('div', { class: 'seg', 'data-stage': k });
            s.style.flex = (v / sum) + ' 1 0';
            s.style.background = 'var(--st-' + STAGE_COLOR[k] + ')';
            used[STAGE_COLOR[k]] = true;
            segs.appendChild(s);
          });
        } else {
          var s = el('div', { class: 'seg' });
          s.style.flex = '1 1 0';
          s.style.background = 'var(--st-total)';
          used.total = true;
          segs.appendChild(s);
        }
        track.setAttribute('aria-label', l.method.label + ': ' + seconds(l.total) + ' per slide');
      } else {
        track.setAttribute('aria-label', l.method.label + ': not measured on this hardware');
      }
      track.appendChild(segs);
      track.appendChild(el('div', { class: 'cover' }));
      bars.appendChild(track);

      var mbRow = el('div', { class: 'mb' + (D.mb_estimated && D.mb_estimated[key] ? ' est' : '') });
      if (D.mb[key]) {
        var bar = el('i');
        bar.style.width = 'calc((100% - 76px) * ' + (D.mb[key] / mbMax).toFixed(4) + ')';
        mbRow.appendChild(bar);
        mbRow.appendChild(el('span', { class: 'mb-val' }, megabytes(key) + (D.mb_estimated && D.mb_estimated[key] ? '*' : '')));
        mbRow.setAttribute('role', 'img');
        mbRow.setAttribute('aria-label', l.method.label + ': ' + megabytes(key) + ' read per slide');
      }
      bars.appendChild(mbRow);

      var au = D.auroc[key];
      var auroc = el('div', { class: 'lane-auroc' });
      auroc.appendChild(el('span', { class: 'k' }, 'AUROC '));
      auroc.appendChild(el('span', { class: 'v' }, au ? au.toFixed(3) : '–'));

      lane.appendChild(name); lane.appendChild(bars);
      lane.appendChild(el('div', { class: 'lane-status' }));
      lane.appendChild(auroc);
      box.appendChild(lane);
    });
    renderLegend(used);
  }

  function paint() {
    var lanes = $('race-lanes').children, data = lanesData();
    for (var i = 0; i < lanes.length; i++) {
      var l = data[i], lane = lanes[i], status = lane.querySelector('.lane-status');
      if (!l.total) { status.textContent = 'not measured'; continue; }
      var p = Math.min(1, state.t / l.total);
      lane.querySelector('.cover').style.width = ((1 - p) * 100) + '%';
      var done = p >= 1;
      lane.classList.toggle('done', done);
      status.textContent = '';
      if (done) {
        status.appendChild(el('span', { class: 'time' }, state.device === 'cpu' ? humanDuration(l.total) : seconds(l.total)));
        var sub = '';
        if (l.method.key === 'full') sub = 'reference';
        else if (l.full) sub = ratio(l.full / l.total) + ' faster than full bag';
        if (state.device === 'cpu') sub = seconds(l.total) + (sub ? ', ' + sub : '');
        status.appendChild(el('span', { class: 'sub' }, sub));
      } else if (state.t > 0) {
        status.appendChild(el('span', { class: 'sub' }, 'running'));
      }
    }
    $('race-clock').textContent = state.device === 'cpu' ? hms(state.t) : (state.t < 60 ? state.t.toFixed(1) + ' s' : Math.floor(state.t / 60) + ' min ' + (state.t % 60).toFixed(0) + ' s');
    paintPipeline(state.t / T.devices[state.device].speed);
  }

  function tick(ts) {
    if (!state.running) return;
    if (state.last !== null) state.t += (ts - state.last) / 1000 * T.devices[state.device].speed;
    state.last = ts;
    var end = maxTotal();
    if (state.t >= end) { state.t = end; state.running = false; }
    paint(); updateButtons();
    if (state.running) requestAnimationFrame(tick);
  }

  function resetRace() {
    state.running = false; state.t = 0; state.last = null;
    var dev = T.devices[state.device];
    $('race-scale').textContent = state.device === 'cpu'
      ? 'Sped up ' + dev.speed + 'x: 1 s on screen is ' + (dev.speed / 60) + ' min on the CPU. The panel below runs at GPU speed.'
      : 'Real time: 1 s on screen is 1 s on the GPU.';
    var cap = dev.description + ' ' + D.times[state.device].source;
    if (lanesData().some(function (l) { return l.stages; })) {
      cap += ' Bar colours split each method by stage, in proportion to the median of each stage; the bar fills over the median total time.';
    }
    cap += ' ' + D.mb_source + ' ' + D.auroc_source;
    for (var k in (D.mb_estimated || {})) cap += ' * ' + D.mb_estimated[k];
    $('race-caption').textContent = cap;
    buildLanes(); paint(); updateButtons();
  }

  function renderTable() {
    var t = el('table');
    t.appendChild(el('caption', null, D.label + ': ' + D.task));
    var head = el('tr');
    ['Method', 'GPU, s', 'CPU, s', 'MB read', 'AUROC'].forEach(function (h) { head.appendChild(el('th', { scope: 'col' }, h)); });
    t.appendChild(head);
    T.methods.forEach(function (m) {
      var tr = el('tr');
      var g = D.times.gpu.methods[m.key], c = D.times.cpu.methods[m.key];
      tr.appendChild(el('th', { scope: 'row' }, m.label));
      tr.appendChild(el('td', null, g ? seconds(g.total).replace(' s', '') : 'not measured'));
      tr.appendChild(el('td', null, c ? num(c.total, 0) : 'not measured'));
      tr.appendChild(el('td', null, D.mb[m.key] ? megabytes(m.key).replace(' MB', '') + (D.mb_estimated && D.mb_estimated[m.key] ? '*' : '') : '–'));
      tr.appendChild(el('td', null, D.auroc[m.key] ? D.auroc[m.key].toFixed(3) : '–'));
      t.appendChild(tr);
    });
    var stageTable = el('table');
    stageTable.appendChild(el('caption', null, 'GPU seconds per stage (median of each stage, Fig. E.1)'));
    var sh = el('tr');
    sh.appendChild(el('th', { scope: 'col' }, 'Method'));
    T.stages.forEach(function (s) { sh.appendChild(el('th', { scope: 'col' }, s.label)); });
    stageTable.appendChild(sh);
    T.methods.forEach(function (m) {
      var g = D.times.gpu.methods[m.key];
      if (!g || !g.stages) return;
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, m.label));
      T.stages.forEach(function (s) { tr.appendChild(el('td', null, String(g.stages[s.key]))); });
      stageTable.appendChild(tr);
    });
    var box = $('race-table');
    box.textContent = '';
    box.appendChild(t);
    box.appendChild(stageTable);
  }

  // ---------- pipeline: Ixtli on one slide ----------
  // Times of Ixtli (k = 256) on the GPU; the panel follows them in real seconds on screen.
  var ST = D.times.gpu.methods.ixtli256.stages;
  var TOTAL = D.times.gpu.methods.ixtli256.total;
  var TM = {};
  (function () {
    TM.thumbStart = ST.open;
    TM.thumbEnd = TM.thumbStart + ST.thumbnail;
    TM.selEnd = TM.thumbEnd + ST.selector;
    TM.readEnd = TM.selEnd + ST.tile_read;
    TM.encEnd = TM.readEnd + ST.encoder;
    TM.total = TOTAL;
    TM.window = (TM.encEnd - TM.selEnd) / P.crops.length;    // one shown tile per window
  })();
  var STEPS = [
    { name: 'Select tiles', time: seconds(TM.selEnd), what: 'open the slide, 1024 px thumbnail, U-Net score map, draw 256 tiles' },
    { name: 'Read and encode', time: seconds(ST.tile_read) + ' + ' + seconds(ST.encoder), what: 'read 256 tiles at 20x, CONCH v1.5' },
    { name: 'Classify', time: short(ST.aggregator), what: 'attention pooling and a linear layer' },
    { name: 'Result', time: 'at ' + seconds(TOTAL), what: 'from the slide file to the prediction' }
  ];
  var pipe = {};
  var last = {};

  function readOrder() {
    // Tiles are read in the order they sit in the slide file: by row, then by column.
    var idx = P.boxes.map(function (b, i) { return i; });
    idx.sort(function (a, b) { return (P.boxes[a][1] - P.boxes[b][1]) || (P.boxes[a][0] - P.boxes[b][0]); });
    var rank = new Array(idx.length);
    idx.forEach(function (i, r) { rank[i] = r; });
    return rank;
  }

  function buildPipeline() {
    var cls = P.classes[P.label];
    $('pipe-slide').textContent = 'TCGA-BRCA slide ' + P.slide_id + ', fold-' + P.run.fold + ' test split, true label ' + cls + '. ' +
      num(P.n_tiles, 0) + ' tissue tiles at 20x.';

    var ol = $('pipe-steps');
    ol.textContent = '';
    pipe.steps = STEPS.map(function (s) {
      var li = el('li', { class: 'step' });
      li.appendChild(el('span', { class: 'step-name' }, s.name));
      var bar = el('div', { class: 'step-bar' }); var fill = el('i'); bar.appendChild(fill);
      li.appendChild(bar);
      var what = el('span', { class: 'step-what' });
      what.appendChild(el('b', { class: 'step-time' }, s.time));
      what.appendChild(document.createTextNode(' ' + s.what));
      li.appendChild(what);
      ol.appendChild(li);
      return { li: li, fill: fill };
    });

    // 1. the slide
    var stage = $('pipe-stage');
    stage.textContent = '';
    stage.style.aspectRatio = P.thumbnail.width + ' / ' + P.thumbnail.height;
    var alt = 'Thumbnail of slide ' + P.slide_id;
    stage.appendChild(el('img', { class: 'base', src: P.thumbnail.src, alt: '', 'aria-hidden': 'true' }));
    pipe.full = el('img', { class: 'full', src: P.thumbnail.src, alt: alt });
    stage.appendChild(pipe.full);
    pipe.heat = el('img', { class: 'heat', src: P.score_map, alt: 'Ixtli score map of the slide' });
    stage.appendChild(pipe.heat);
    var H = 1000 * P.thumbnail.height / P.thumbnail.width;
    var s = svg('svg', { viewBox: '0 0 1000 ' + H.toFixed(1), preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    pipe.boxes = svg('g', { class: 'boxes' });
    var amax = Math.max.apply(null, P.attention);
    pipe.order = readOrder();
    // A tile is about 2 px wide at this size, so each drawn tile is marked by a dot at its
    // centre; with attention, the dot's area is proportional to the tile's weight.
    pipe.rects = P.boxes.map(function (b, i) {
      var r = svg('circle', {
        cx: ((b[0] + b[2]) / 2 * 1000).toFixed(2), cy: ((b[1] + b[3]) / 2 * H).toFixed(2), r: 5
      });
      r.style.setProperty('--d', (i * 2) + 'ms');                   // highest score appears first
      r.style.setProperty('--r', (2 + 15 * Math.sqrt(P.attention[i] / amax)).toFixed(2) + 'px');
      pipe.boxes.appendChild(r);
      return r;
    });
    s.appendChild(pipe.boxes);
    pipe.ring = svg('g', { class: 'ring', transform: 'translate(-100 -100)' });
    pipe.ring.appendChild(svg('circle', { class: 'o', r: 15 }));
    pipe.ring.appendChild(svg('circle', { class: 'i', r: 15 }));
    s.appendChild(pipe.ring);
    pipe.H = H;
    stage.appendChild(s);
    pipe.hint = el('div', { class: 'stage-hint' }, 'Press Start');
    stage.appendChild(pipe.hint);

    // 2. one tile and its feature
    var tile = $('pipe-tile');
    tile.textContent = '';
    var pic = el('div', { class: 'tile-pic' });
    pipe.tileImg = el('img', { alt: '' });
    pic.appendChild(pipe.tileImg);
    pipe.tileNote = el('p', { class: 'meta' });
    var vec = el('div', { class: 'tile-vec' });
    pipe.vec = el('canvas', { class: 'vec', width: 1, height: 1, role: 'img' });
    vec.appendChild(el('span', { class: 'arrow', 'aria-hidden': 'true' }, 'CONCH v1.5 →'));
    vec.appendChild(pipe.vec);
    vec.appendChild(scaleKey('div'));
    tile.appendChild(pic); tile.appendChild(vec); tile.appendChild(pipe.tileNote);

    var crops = $('pipe-crops');
    crops.textContent = '';
    pipe.cropBtns = P.crops.map(function (c, i) {
      var b = el('button', { type: 'button', 'aria-label': 'Show tile ' + c.rank });
      b.appendChild(el('img', { src: c.src, alt: '' }));
      b.addEventListener('click', function () {
        state.pinned = i;
        last = {};
        paintPipeline(state.t / T.devices[state.device].speed);
      });
      crops.appendChild(b);
      return b;
    });

    // 3. the slide vector and the probabilities
    var box = $('pipe-class');
    box.textContent = '';
    box.appendChild(el('p', { class: 'meta' }, 'Attention-weighted mean of the 256 tile features (' + P.slide_vector.length + ' values)'));
    pipe.slideVec = el('canvas', { class: 'vec slide-vec', width: 1, height: 1, role: 'img', 'aria-label': 'Slide feature, ' + P.slide_vector.length + ' values' });
    box.appendChild(pipe.slideVec);
    box.appendChild(scaleKey('seq'));
    box.appendChild(el('p', { class: 'meta arrow-down', 'aria-hidden': 'true' }, 'linear layer ↓'));
    pipe.probs = P.classes.map(function (c, i) {
      var row = el('div', { class: 'prob-row' + (i === P.label ? ' truth' : '') });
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

    var k = P.k;
    $('pipe-caption').textContent = 'Real data of this slide from the trained fold-0 model: the thumbnail, the U-Net score map, one draw of ' + k +
      ' tiles at temperature ' + P.run.temperature + ' (' + pct(k / P.n_tiles) + ' of the tissue), the CONCH v1.5 feature of each tile as the classifier receives it (colour clipped at ±2.5), ' +
      'the attention weight of each tile and the class probabilities of this draw. Panel 2 shows the ' + P.crops.length + ' tiles of highest score; the other ' + (k - P.crops.length) +
      ' go through the same steps, and the tiles are read and encoded in batches. Step times are the medians of Ixtli on one A100 (Fig. E.1). Steps of a few milliseconds are drawn slower than they ran so they can be seen.';
    drawVectors(true);
  }

  function scaleKey(kind) {
    var k = el('div', { class: 'scale-key ' + kind });
    if (kind === 'div') {
      k.appendChild(el('span', null, '−2.5'));
      k.appendChild(el('i'));
      k.appendChild(el('span', null, '0'));
      k.appendChild(el('i', { class: 'pos' }));
      k.appendChild(el('span', null, '+2.5'));
    } else {
      k.appendChild(el('span', null, '0'));
      k.appendChild(el('i'));
      k.appendChild(el('span', null, num(Math.max.apply(null, P.slide_vector), 1)));
    }
    return k;
  }

  // Feature maps: 768 values as 24 rows of 32, the slide feature as 16 rows of 32.
  var colors = null;
  function readColors() {
    colors = {
      neg: hexRgb(cssVar('--div-neg')), mid: hexRgb(cssVar('--div-mid')), pos: hexRgb(cssVar('--div-pos')),
      lo: hexRgb(cssVar('--seq-lo')), hi: hexRgb(cssVar('--seq-hi')), empty: cssVar('--track')
    };
  }
  function drawMap(canvas, values, visible, kind, cols) {
    var rows = Math.ceil(values.length / cols);
    var cell = 6, gap = 0;
    var dpr = window.devicePixelRatio || 1;
    var w = cols * cell, h = rows * cell;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.aspectRatio = w + ' / ' + h;
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var vmax = kind === 'seq' ? Math.max.apply(null, values) : 2.5;
    for (var i = 0; i < values.length; i++) {
      var x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      if (i >= visible) { ctx.fillStyle = colors.empty; ctx.fillRect(x, y, cell - gap, cell - gap); continue; }
      var v = values[i];
      if (kind === 'seq') ctx.fillStyle = mix(colors.lo, colors.hi, Math.min(1, v / vmax));
      else if (v < 0) ctx.fillStyle = mix(colors.mid, colors.neg, Math.min(1, -v / vmax));
      else ctx.fillStyle = mix(colors.mid, colors.pos, Math.min(1, v / vmax));
      ctx.fillRect(x, y, cell - gap, cell - gap);
    }
  }
  function drawVectors(force) {
    readColors();
    if (force) last = {};
    paintPipeline(state.t / T.devices[state.device].speed);
  }

  function setClass(node, name, on) {
    if (node.classList.contains(name) !== on) node.classList.toggle(name, on);
  }

  function paintPipeline(p) {
    if (!pipe.steps) return;
    var started = p > 0;
    // steps
    var prog = [
      clamp01(p / TM.selEnd),
      clamp01((p - TM.selEnd) / (TM.encEnd - TM.selEnd)),
      clamp01((p - TM.encEnd) / (TM.total - TM.encEnd)),
      p >= TM.total ? 1 : 0
    ];
    var active = prog.findIndex ? prog.findIndex(function (x) { return x < 1; }) : -1;
    pipe.steps.forEach(function (s, i) {
      s.fill.style.width = (prog[i] * 100) + '%';
      setClass(s.li, 'done', prog[i] >= 1);
      setClass(s.li, 'active', started && i === active);
    });

    // 1. thumbnail, score map, drawn tiles, then attention
    setClass(pipe.hint, 'gone', started);
    var q = clamp01((p - TM.thumbStart) / ST.thumbnail);
    pipe.full.style.clipPath = 'inset(0 0 ' + ((1 - q) * 100).toFixed(2) + '% 0)';
    var attend = p >= TM.encEnd;
    setClass(pipe.heat, 'on', p >= TM.thumbEnd);
    setClass(pipe.heat, 'faded', attend);
    setClass(pipe.boxes, 'drawn', p >= TM.selEnd);
    setClass(pipe.boxes, 'attend', attend);
    var nRead = p < TM.selEnd ? 0 : Math.floor(P.k * clamp01((p - TM.selEnd) / ST.tile_read));
    if (last.nRead !== nRead) {
      for (var i = 0; i < pipe.rects.length; i++) setClass(pipe.rects[i], 'read', pipe.order[i] < nRead);
      last.nRead = nRead;
    }
    var nEnc = Math.floor(P.k * clamp01((p - TM.readEnd) / ST.encoder));
    var count;
    if (!started) count = num(P.n_tiles, 0) + ' tissue tiles in this slide. The selector sees only the thumbnail.';
    else if (p < TM.thumbEnd) count = 'Reading the 1024 px thumbnail.';
    else if (p < TM.selEnd) count = 'U-Net score map, then a draw of ' + P.k + ' tiles.';
    else if (p < TM.readEnd) count = 'Drew ' + P.k + ' of ' + num(P.n_tiles, 0) + ' tiles. Read ' + nRead + ' of ' + P.k + ' at 20x.';
    else if (!attend) count = 'Read ' + P.k + ' tiles. Encoded ' + nEnc + ' of ' + P.k + '.';
    else count = 'Attention over the ' + P.k + ' tiles: the larger the dot, the more the tile weighs in the slide feature.';
    if (last.count !== count) { $('pipe-count').textContent = count; last.count = count; }

    // 2. the shown tile and its feature
    var ci = -1, reveal = 0;
    if (state.pinned !== null) { ci = state.pinned; reveal = 1; }
    else if (p >= TM.selEnd) {
      ci = Math.min(P.crops.length - 1, Math.floor((p - TM.selEnd) / TM.window));
      reveal = clamp01((p - TM.selEnd - ci * TM.window) / (0.6 * TM.window));
    }
    var shown = Math.min(P.crops.length, p >= TM.selEnd ? Math.floor((p - TM.selEnd) / TM.window) + 1 : 0);
    pipe.cropBtns.forEach(function (b, i) {
      b.disabled = i >= shown && state.pinned === null && !(p >= TM.encEnd);
      b.setAttribute('aria-pressed', i === ci ? 'true' : 'false');
    });
    var visible = Math.round(reveal * P.crops[0].features.length);
    if (last.ci !== ci || last.visible !== visible) {
      var tile = $('pipe-tile');
      setClass(tile, 'empty', ci < 0);
      if (ci < 0) {
        pipe.tileImg.removeAttribute('src');
        pipe.tileNote.textContent = 'Waiting for the selected tiles.';
        drawMap(pipe.vec, P.crops[0].features, 0, 'div', 32);
        pipe.ring.setAttribute('transform', 'translate(-100 -100)');
      } else {
        var c = P.crops[ci];
        if (last.ci !== ci) {
          pipe.tileImg.src = c.src;
          pipe.tileImg.alt = 'Tile ranked ' + c.rank + ' by the selector, read at 20x';
          pipe.vec.setAttribute('aria-label', 'CONCH v1.5 feature of tile ' + c.rank + ', 768 values');
          pipe.tileNote.textContent = 'Tile ' + c.rank + ' of ' + P.k + ' by selector score, 256 × 256 px at 20x, and its 768-value feature. Attention weight ' +
            (c.attention * 100).toFixed(2) + '% (uniform would be ' + (100 / P.k).toFixed(2) + '%).';
          pipe.ring.setAttribute('transform', 'translate(' + ((c.box[0] + c.box[2]) / 2 * 1000).toFixed(1) + ' ' +
            ((c.box[1] + c.box[3]) / 2 * pipe.H).toFixed(1) + ')');
        }
        drawMap(pipe.vec, c.features, visible, 'div', 32);
      }
      last.ci = ci; last.visible = visible;
    }

    // 3. classification
    var cls = p >= TM.encEnd;
    if (last.cls !== cls) {
      drawMap(pipe.slideVec, P.slide_vector, cls ? P.slide_vector.length : 0, 'seq', 32);
      setClass(pipe.slideVec, 'on', cls);
      last.cls = cls;
    }
    var res = p >= TM.total;
    if (last.res !== res) {
      pipe.probs.forEach(function (r, i) {
        r.fill.style.width = res ? (P.probabilities[i] * 100) + '%' : '0';
        r.v.textContent = res ? pct(P.probabilities[i]) : '';
      });
      var best = P.probabilities.indexOf(Math.max.apply(null, P.probabilities));
      pipe.verdict.textContent = res
        ? 'Predicted ' + P.classes[best] + ' at ' + seconds(TOTAL) + '. True label ' + P.classes[P.label] + (best === P.label ? ': correct.' : ': wrong.')
        : (cls ? 'Classifying…' : 'Waiting for the tile features.');
      setClass(pipe.verdict, 'pending', !res);
      setClass(pipe.verdict, 'right', res && best === P.label);
      setClass(pipe.verdict, 'wrong', res && best !== P.label);
      last.res = res;
    }
  }

  // ---------- start ----------
  var h = parseHash();
  if (h.device && T.devices[h.device]) state.device = h.device;
  buildControls();
  buildPipeline();
  resetRace();
  renderTable();
  if (h.end) { state.t = maxTotal(); paint(); updateButtons(); }
  else if (h.t) { state.t = Math.min(maxTotal(), Math.max(0, Number(h.t) || 0)); paint(); updateButtons(); }
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var redraw = function () { drawVectors(true); };
    if (mq.addEventListener) mq.addEventListener('change', redraw); else if (mq.addListener) mq.addListener(redraw);
  }
})();
