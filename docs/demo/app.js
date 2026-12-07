/* Ixtli demo. Classic script, no modules, no fetch, no storage: the page must also run
   inside a sandboxed iframe with an opaque origin. Data comes from demo/data/*.js. */
(function () {
  'use strict';

  var T = window.IXTLI_DEMO_TIMINGS;
  var SLIDES = window.IXTLI_DEMO_SLIDES || [];
  var SVGNS = 'http://www.w3.org/2000/svg';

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
  function svg(tag, attrs, text) {
    var e = document.createElementNS(SVGNS, tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function num(x, digits) {
    return x.toLocaleString('en-US', { maximumFractionDigits: digits === undefined ? 3 : digits });
  }
  var precision = 'exact';
  function seconds(x) {
    // As printed in the paper: three significant digits below 100 s, integers above.
    // Rounded values are shown exactly as given, without adding digits.
    if (x >= 100) return num(Math.round(x), 0) + ' s';
    if (precision === 'rounded') return String(x) + ' s';
    return x.toPrecision(3) + ' s';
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
  function dataset(key) {
    for (var i = 0; i < T.datasets.length; i++) if (T.datasets[i].key === key) return T.datasets[i];
    return T.datasets[0];
  }
  function parseHash() {
    var out = {};
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      out[decodeURIComponent(p[0])] = p.length > 1 ? decodeURIComponent(p[1]) : '1';
    });
    return out;
  }

  // ---------- race ----------
  var state = { dataset: T.datasets[0].key, device: 'gpu', t: 0, running: false, last: null, override: null };

  function raceSource() {
    // The times the race replays: the dataset medians, or one slide's own measured times.
    if (state.override) {
      var st = state.override.timings || {};
      return { methods: (st[state.device] || {}), source: 'Measured on slide ' + state.override.slide_id + '.', precision: 'exact' };
    }
    var d = dataset(state.dataset);
    var dev = d.times[state.device];
    return { methods: dev ? dev.methods : {}, source: dev ? dev.source : '', precision: d.precision };
  }
  function deviceAvailable(dev) {
    if (state.override) return !!(state.override.timings && state.override.timings[dev]);
    return !!dataset(state.dataset).times[dev];
  }
  function lanesData() {
    var src = raceSource().methods;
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
    var sel = $('race-dataset');
    T.datasets.forEach(function (d) {
      sel.appendChild(el('option', { value: d.key }, d.label + (d.precision === 'rounded' ? ' (rounded)' : '')));
    });
    sel.value = state.dataset;
    sel.addEventListener('change', function () {
      state.dataset = sel.value;
      state.override = null;
      if (!deviceAvailable(state.device)) state.device = 'gpu';
      resetRace();
      renderSummary();
    });
    var seg = $('race-device');
    Object.keys(T.devices).forEach(function (k) {
      var b = el('button', { type: 'button', role: 'radio', 'data-device': k }, T.devices[k].label);
      b.addEventListener('click', function () {
        if (b.disabled) return;
        state.device = k;
        resetRace();
      });
      seg.appendChild(b);
    });
    $('race-start').addEventListener('click', function () {
      if (state.running) { state.running = false; updateButtons(); return; }
      if (state.t >= maxTotal()) state.t = 0;
      state.running = true; state.last = null;
      updateButtons();
      requestAnimationFrame(tick);
    });
    $('race-end').addEventListener('click', function () {
      state.running = false; state.t = maxTotal(); paint(); updateButtons();
    });
    $('race-reset').addEventListener('click', function () { resetRace(); });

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
  }

  function updateButtons() {
    var done = state.t >= maxTotal();
    $('race-start').textContent = state.running ? 'Pause' : (state.t > 0 && !done ? 'Resume' : (done && state.t > 0 ? 'Replay' : 'Start'));
    $('race-end').disabled = done;
    var btns = $('race-device').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var k = btns[i].getAttribute('data-device');
      btns[i].setAttribute('aria-checked', k === state.device ? 'true' : 'false');
      btns[i].disabled = !deviceAvailable(k);
      btns[i].title = btns[i].disabled ? 'Not measured for this dataset' : '';
    }
  }

  function buildLanes() {
    var box = $('race-lanes');
    box.textContent = '';
    var used = {};
    lanesData().forEach(function (l) {
      var lane = el('div', { class: 'lane' + (l.method.ours ? ' ours' : '') + (l.total ? '' : ' na'), 'data-method': l.method.key });
      var name = el('div', { class: 'lane-name' }, l.method.label);
      var au = state.override ? null : dataset(state.dataset).auroc[l.method.key];
      name.appendChild(el('span', { class: 'auroc' }, au ? 'AUROC ' + au.toFixed(3) : 'AUROC not reported'));
      var track = el('div', { class: 'track', role: 'img' });
      var segs = el('div', { class: 'segs' });
      if (l.total) {
        if (l.stages) {
          var sum = 0, keys = ['open', 'thumbnail', 'lowres', 'selector', 'tile_read', 'encoder', 'aggregator'];
          keys.forEach(function (k) { sum += l.stages[k] || 0; });
          keys.forEach(function (k) {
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
        track.setAttribute('aria-label', l.method.label + ': not measured');
      }
      track.appendChild(segs);
      track.appendChild(el('div', { class: 'cover' }));
      var status = el('div', { class: 'lane-status' });
      lane.appendChild(name); lane.appendChild(track); lane.appendChild(status);
      box.appendChild(lane);
    });
    renderLegend(used);
  }

  function paint() {
    var lanes = $('race-lanes').children, data = lanesData();
    precision = raceSource().precision;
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
        else if (l.full) sub = (precision === 'rounded' ? 'about ' : '') + ratio(l.full / l.total) + ' faster than full bag';
        if (state.device === 'cpu') sub = seconds(l.total) + (sub ? ', ' + sub : '');
        status.appendChild(el('span', { class: 'sub' }, sub));
      } else if (state.t > 0) {
        status.appendChild(el('span', { class: 'sub' }, 'running'));
      }
    }
    $('race-clock').textContent = state.device === 'cpu' ? hms(state.t) : (state.t < 60 ? state.t.toFixed(1) + ' s' : Math.floor(state.t / 60) + ' min ' + (state.t % 60).toFixed(0) + ' s');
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
    var src = raceSource();
    $('race-scale').textContent = state.device === 'cpu'
      ? 'Sped up ' + dev.speed + 'x: 1 s on screen is ' + (dev.speed / 60) + ' min on the CPU.'
      : 'Real time: 1 s on screen is 1 s on the GPU.';
    var cap = dev.description + ' ' + src.source;
    if (src.precision === 'rounded') cap += ' These values are rounded as printed in the figure.';
    if (!state.override && raceSource().methods.full && lanesData().some(function (l) { return l.stages; })) {
      cap += ' Bar colours split each method by stage, in proportion to the median of each stage; the bar fills over the median total time.';
    }
    $('race-caption').textContent = cap;
    var banner = $('race-override');
    if (state.override) {
      if (!banner) {
        banner = el('p', { id: 'race-override', class: 'scale-note' });
        $('race-lanes').parentNode.insertBefore(banner, $('race-lanes'));
      }
      banner.textContent = 'Replaying the times measured on slide ' + state.override.slide_id + '. ';
      var back = el('button', { type: 'button' }, 'Back to the medians');
      back.addEventListener('click', function () { state.override = null; resetRace(); });
      banner.appendChild(back);
    } else if (banner) {
      banner.parentNode.removeChild(banner);
    }
    buildLanes(); paint(); updateButtons();
  }

  // ---------- summary chart ----------
  var tooltip = null;
  function renderSummary() {
    var d = dataset(state.dataset);
    precision = d.precision;
    var box = $('summary-chart');
    box.textContent = '';
    var legend = el('div', { class: 'chart-legend' });
    var a = el('span'); a.appendChild(el('i', { class: 'k-gpu' })); a.appendChild(document.createTextNode(T.devices.gpu.label));
    legend.appendChild(a);
    if (d.times.cpu) {
      var b = el('span'); b.appendChild(el('i', { class: 'k-cpu' })); b.appendChild(document.createTextNode(T.devices.cpu.label));
      legend.appendChild(b);
    }
    box.appendChild(legend);

    var rows = T.methods.map(function (m) {
      var g = d.times.gpu && d.times.gpu.methods[m.key], c = d.times.cpu && d.times.cpu.methods[m.key];
      return { m: m, gpu: g ? g.total : null, cpu: c ? c.total : null, auroc: d.auroc[m.key] };
    });
    var vals = [];
    rows.forEach(function (r) { if (r.gpu) vals.push(r.gpu); if (r.cpu) vals.push(r.cpu); });
    var lo = Math.floor(Math.log10(Math.min.apply(null, vals)));
    var hi = Math.ceil(Math.log10(Math.max.apply(null, vals)));

    var W = Math.max(300, box.clientWidth || 600);
    var narrow = W < 560;
    var L = narrow ? 112 : 150, R = narrow ? 44 : 64, top = 26, rowH = 30, axisH = 40;
    var H = top + rows.length * rowH + axisH;
    var plotW = W - L - R;
    function x(v) { return L + (Math.log10(v) - lo) / (hi - lo) * plotW; }

    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img',
      'aria-label': 'Median seconds per slide for every method on ' + d.label + ', log scale. The table below has the same numbers.' });
    for (var e = lo; e <= hi; e++) {
      var gx = x(Math.pow(10, e));
      s.appendChild(svg('line', { class: 'gridline', x1: gx, x2: gx, y1: top, y2: top + rows.length * rowH }));
      var lab = Math.pow(10, e);
      var txt = lab >= 1000 ? (lab / 1000) + 'K' : (lab < 1 ? String(lab) : String(lab));
      s.appendChild(svg('text', { x: gx, y: top + rows.length * rowH + 16, 'text-anchor': 'middle' }, txt));
    }
    s.appendChild(svg('text', { x: L + plotW / 2, y: H - 4, 'text-anchor': 'middle' }, 'seconds per slide (log scale)'));

    rows.forEach(function (r, i) {
      var cy = top + i * rowH + rowH / 2;
      s.appendChild(svg('text', { class: 'row-label' + (r.m.ours ? ' ours' : ''), x: L - 10, y: cy, 'text-anchor': 'end', 'dominant-baseline': 'middle' },
        narrow ? r.m.label.replace(' (k = ', ' k=').replace(')', '') : r.m.label));
      if (r.gpu && r.cpu) s.appendChild(svg('line', { class: 'span', x1: x(r.gpu), x2: x(r.cpu), y1: cy, y2: cy }));
      if (r.gpu) s.appendChild(svg('circle', { class: 'gpu', cx: x(r.gpu), cy: cy, r: 5 }));
      if (r.cpu) s.appendChild(svg('circle', { class: 'cpu', cx: x(r.cpu), cy: cy, r: 4.5 }));
      s.appendChild(svg('text', { class: 'auroc-val', x: W - 2, y: cy, 'text-anchor': 'end', 'dominant-baseline': 'middle' },
        r.auroc ? r.auroc.toFixed(3) : 'n/r'));
      var hit = svg('rect', { class: 'hit', x: 0, y: cy - rowH / 2, width: W, height: rowH, tabindex: 0 });
      var tip = r.m.label + '\nGPU: ' + (r.gpu ? seconds(r.gpu) : 'not measured') +
        (d.times.cpu ? '\nCPU: ' + (r.cpu ? seconds(r.cpu) + ' (' + humanDuration(r.cpu) + ')' : 'not measured') : '') +
        '\nAUROC: ' + (r.auroc ? r.auroc.toFixed(3) : 'not reported');
      hit.setAttribute('aria-label', tip.replace(/\n/g, '. '));
      function show() { showTip(tip, x(r.gpu || r.cpu || Math.pow(10, lo)), cy); }
      hit.addEventListener('mouseenter', show);
      hit.addEventListener('focus', show);
      hit.addEventListener('mouseleave', hideTip);
      hit.addEventListener('blur', hideTip);
      s.appendChild(hit);
    });
    s.appendChild(svg('text', { x: W - 2, y: 12, 'text-anchor': 'end' }, 'AUROC'));
    box.appendChild(s);
    tooltip = el('div', { class: 'tooltip', hidden: '' });
    box.appendChild(tooltip);
    renderTable(d);
  }
  function showTip(text, px, py) {
    tooltip.textContent = '';
    text.split('\n').forEach(function (line, i) {
      tooltip.appendChild(i === 0 ? el('strong', null, line) : document.createTextNode(line));
      tooltip.appendChild(el('br'));
    });
    tooltip.hidden = false;
    var box = $('summary-chart');
    var left = Math.min(Math.max(0, px + 12), box.clientWidth - tooltip.offsetWidth);
    tooltip.style.left = left + 'px';
    tooltip.style.top = (py + 30) + 'px';
  }
  function hideTip() { if (tooltip) tooltip.hidden = true; }

  function renderTable(d) {
    var box = $('summary-table');
    box.textContent = '';
    var stageKeys = T.stages.map(function (s) { return s.key; });
    var hasStages = d.times.gpu && T.methods.some(function (m) { var v = d.times.gpu.methods[m.key]; return v && v.stages; });
    var t = el('table');
    t.appendChild(el('caption', null, d.label + ': ' + d.task + (d.precision === 'rounded' ? ' (times rounded as printed in Fig. E.1)' : '')));
    var head = el('tr');
    var cols = ['Method', 'AUROC', 'GPU s', 'CPU s'];
    if (hasStages) cols = cols.concat(T.stages.map(function (s) { return 'GPU ' + s.label; }));
    cols.forEach(function (c) { head.appendChild(el('th', { scope: 'col' }, c)); });
    var thead = el('thead'); thead.appendChild(head); t.appendChild(thead);
    var tb = el('tbody');
    T.methods.forEach(function (m) {
      var tr = el('tr');
      var g = d.times.gpu && d.times.gpu.methods[m.key], c = d.times.cpu && d.times.cpu.methods[m.key];
      tr.appendChild(el('th', { scope: 'row' }, m.label));
      tr.appendChild(el('td', null, d.auroc[m.key] ? d.auroc[m.key].toFixed(3) : 'not reported'));
      tr.appendChild(el('td', null, g ? num(g.total) : 'not measured'));
      tr.appendChild(el('td', null, c ? num(c.total) : 'not measured'));
      if (hasStages) stageKeys.forEach(function (k) {
        tr.appendChild(el('td', null, g && g.stages ? num(g.stages[k] || 0) : ''));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    box.appendChild(t);
    box.appendChild(el('p', { class: 'caption' }, d.auroc_source + ' ' + (d.times.gpu ? d.times.gpu.source : '') + ' ' + (d.times.cpu ? 'CPU: ' + d.times.cpu.source : '') +
      (hasStages ? ' Stage columns are the median of each stage, so they do not add up exactly to the total, which is the median of the totals.' : '')));
  }

  // ---------- explorer ----------
  var ex = { dataset: null, slide: null, k: null, heat: true, crop: null };

  function renderExplorer() {
    var body = $('explorer-body');
    body.textContent = '';
    if (!SLIDES.length) {
      body.appendChild(el('div', { class: 'empty' },
        'Example slides are being added: public TCGA and CAMELYON17 test slides, each with its thumbnail, Ixtli\'s score map, the tiles it drew at 256 and at 4 tiles, and its prediction next to the true label.'));
      return;
    }
    var names = [];
    SLIDES.forEach(function (s) { if (names.indexOf(s.dataset) < 0) names.push(s.dataset); });
    if (!ex.dataset || names.indexOf(ex.dataset) < 0) ex.dataset = names[0];
    var tabs = el('div', { class: 'segmented tabs', role: 'radiogroup', 'aria-label': 'Dataset' });
    names.forEach(function (n) {
      var b = el('button', { type: 'button', role: 'radio', 'aria-checked': n === ex.dataset ? 'true' : 'false' }, n);
      b.addEventListener('click', function () { ex.dataset = n; ex.slide = null; renderExplorer(); });
      tabs.appendChild(b);
    });
    body.appendChild(tabs);
    var list = SLIDES.filter(function (s) { return s.dataset === ex.dataset; });
    if (!ex.slide || list.indexOf(ex.slide) < 0) { ex.slide = list[0]; ex.crop = null; }
    var cards = el('div', { class: 'cards' });
    list.forEach(function (s) {
      var c = el('button', { type: 'button', class: 'slide-card', 'aria-pressed': s === ex.slide ? 'true' : 'false' });
      c.appendChild(el('img', { src: s.thumbnail.src, alt: '' }));
      c.appendChild(el('span', null, s.classes[s.label]));
      c.appendChild(el('span', { class: 'card-id' }, s.slide_id));
      c.addEventListener('click', function () { ex.slide = s; ex.crop = null; renderExplorer(); });
      cards.appendChild(c);
    });
    body.appendChild(cards);
    body.appendChild(renderViewer(ex.slide));
  }

  function renderViewer(s) {
    var budgets = Object.keys(s.budgets).sort(function (a, b) { return Number(b) - Number(a); });
    if (!ex.k || budgets.indexOf(ex.k) < 0) ex.k = budgets[0];
    var wrap = el('div', { class: 'viewer' });
    var stage = el('div', { class: 'stage' });
    stage.style.aspectRatio = s.thumbnail.width + ' / ' + s.thumbnail.height;
    stage.appendChild(el('img', { src: s.thumbnail.src, alt: 'Thumbnail of slide ' + s.slide_id, width: s.thumbnail.width, height: s.thumbnail.height }));
    if (s.score_map && ex.heat) stage.appendChild(el('img', { class: 'heat', src: s.score_map, alt: '' }));
    var o = svg('svg', { viewBox: '0 0 1 1', preserveAspectRatio: 'none' });
    var crops = s.crops || [];
    s.budgets[ex.k].boxes.forEach(function (b) {
      var crop = null;
      crops.forEach(function (c) { if (c.box[0] === b[0] && c.box[1] === b[1] && c.box[2] === b[2] && c.box[3] === b[3]) crop = c; });
      var r = svg('rect', { class: 'tile-box' + (crop ? ' has-crop' : '') + (crop && crop === ex.crop ? ' active' : ''),
        x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] });
      if (crop) {
        r.setAttribute('tabindex', '0');
        r.setAttribute('role', 'button');
        r.setAttribute('aria-label', 'Show tile ranked ' + crop.rank + ' at 20x');
        var pick = function () { ex.crop = crop; renderExplorer(); };
        r.addEventListener('click', pick);
        r.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
      }
      o.appendChild(r);
    });
    stage.appendChild(o);
    wrap.appendChild(stage);

    var side = el('div', { class: 'side' });
    side.appendChild(el('h3', null, s.slide_id));
    side.appendChild(el('p', { class: 'meta' }, s.dataset + ', ' + s.task + '. ' + s.source + '. Test split of fold ' + s.run.fold + '.'));
    var tg = el('div', { class: 'toggles' });
    if (s.score_map) {
      var hl = el('label'); var hc = el('input', { type: 'checkbox' }); hc.checked = ex.heat;
      hc.addEventListener('change', function () { ex.heat = hc.checked; renderExplorer(); });
      hl.appendChild(hc); hl.appendChild(document.createTextNode('Score map'));
      tg.appendChild(hl);
    }
    var kseg = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Tiles drawn' });
    budgets.forEach(function (k) {
      var b = el('button', { type: 'button', role: 'radio', 'aria-checked': k === ex.k ? 'true' : 'false' }, k + ' tiles');
      b.addEventListener('click', function () { ex.k = k; ex.crop = null; renderExplorer(); });
      kseg.appendChild(b);
    });
    tg.appendChild(kseg);
    side.appendChild(tg);

    var pr = s.budgets[ex.k].probabilities;
    var pred = 0; pr.forEach(function (p, i) { if (p > pr[pred]) pred = i; });
    var right = pred === s.label;
    side.appendChild(el('p', { class: 'verdict ' + (right ? 'right' : 'wrong') },
      'Predicted ' + s.classes[pred] + ' (' + (pr[pred] * 100).toFixed(1) + '%). True label: ' + s.classes[s.label] + '. ' + (right ? 'Correct.' : 'Wrong.')));
    var pb = el('div', { class: 'prob' });
    pr.forEach(function (p, i) {
      var row = el('div', { class: 'prob-row' });
      row.appendChild(el('span', null, s.classes[i]));
      var bar = el('div', { class: 'prob-bar' }); var fill = el('i'); fill.style.width = (p * 100) + '%'; bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('span', null, (p * 100).toFixed(1) + '%'));
      pb.appendChild(row);
    });
    side.appendChild(pb);
    var k = Number(ex.k);
    side.appendChild(el('p', null, 'Ixtli read and encoded ' + num(k, 0) + ' of ' + num(s.n_tiles, 0) + ' tissue tiles (' + (100 * k / s.n_tiles).toFixed(1) + '%).'));
    if (ex.crop) {
      side.appendChild(el('img', { class: 'crop', src: ex.crop.src, alt: 'Tile ranked ' + ex.crop.rank + ' at 20x' }));
      side.appendChild(el('p', { class: 'meta' }, 'Tile ranked ' + ex.crop.rank + ' by the selector, as read at 20x.'));
    } else if (crops.length) {
      side.appendChild(el('p', { class: 'meta' }, 'Tiles outlined in white can be opened: click one to see it at 20x.'));
    }
    if (s.timings) {
      var rb = el('button', { type: 'button' }, 'Replay this slide\'s measured times');
      rb.addEventListener('click', function () {
        state.override = s;
        if (!deviceAvailable(state.device)) state.device = s.timings.gpu ? 'gpu' : 'cpu';
        resetRace();
        $('race').scrollIntoView({ behavior: 'smooth' });
      });
      side.appendChild(rb);
    }
    wrap.appendChild(side);
    return wrap;
  }

  // ---------- start ----------
  var h = parseHash();
  if (h.dataset) state.dataset = dataset(h.dataset).key;
  if (h.device && T.devices[h.device] && dataset(state.dataset).times[h.device]) state.device = h.device;
  buildControls();
  $('race-dataset').value = state.dataset;
  resetRace();
  renderSummary();
  renderExplorer();
  if (h.end) { state.t = maxTotal(); paint(); updateButtons(); }
  var rt = null;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(renderSummary, 150); });
})();
