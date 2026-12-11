/* Pure helpers of the Try page: data URL, binary formats, the tile draw, colours, statistics, byte
   ranges and number formats. No DOM here. */
(function (scope) {
  'use strict';

  var GRID = 336;

  // ---- data location ------------------------------------------------------------------------

  function isLoopback(host) {
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }

  // The data root: DATA_URL from config.js, or ?data=<url> for local testing. The override is taken
  // only from this site, from this computer (localhost) or from Hugging Face, so that a shared link
  // cannot point the page at data from anywhere else.
  function resolveDataUrl(base, loc) {
    var raw = new URLSearchParams(loc.search).get('data');
    var out = base, custom = false;
    if (raw) {
      try {
        var u = new URL(raw, loc.href);
        var hf = u.protocol === 'https:' && (u.hostname === 'huggingface.co' || /\.hf\.co$/.test(u.hostname));
        var local = (u.protocol === 'http:' || u.protocol === 'https:') &&
          (u.origin === loc.origin || isLoopback(u.hostname));
        if (hf || local) { out = u.href; custom = true; }
      } catch (e) { /* not a URL: keep the default */ }
    }
    if (out.charAt(out.length - 1) !== '/') out += '/';
    return { url: out, custom: custom, rejected: !!raw && !custom };
  }

  // ---- binary formats (little-endian, like every platform browsers run on) --------------------

  var HALF = null;
  function halfTable() {
    if (HALF) return HALF;
    HALF = new Float32Array(65536);
    for (var h = 0; h < 65536; h++) {
      var s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
      HALF[h] = e === 0 ? s * f * Math.pow(2, -24)
        : e === 31 ? (f ? NaN : s * Infinity)
          : s * (1 + f / 1024) * Math.pow(2, e - 15);
    }
    return HALF;
  }

  function decodeF16(buffer) {
    var src = new Uint16Array(buffer), out = new Float32Array(src.length), t = halfTable();
    for (var i = 0; i < src.length; i++) out[i] = t[src[i]];
    return out;
  }

  // Features of the chosen tiles only: int8 row i times scale[i], as one k x 768 float32 matrix.
  function dequantize(q, scale, idx, dim) {
    var out = new Float32Array(idx.length * dim);
    for (var r = 0; r < idx.length; r++) {
      var i = idx[r], s = scale[i], src = i * dim, dst = r * dim;
      for (var j = 0; j < dim; j++) out[dst + j] = q[src + j] * s;
    }
    return out;
  }

  // ---- tiles on the 336 x 336 grid ------------------------------------------------------------

  function clampCell(v) { return v < 0 ? 0 : v > GRID - 1 ? GRID - 1 : v; }

  // Grid cell of every tile, from its level-0 top-left corner: the selector's score of a tile is
  // the map value at this cell.
  function tileCells(coords, level0) {
    var n = coords.length / 2, w0 = level0[0], h0 = level0[1], out = new Uint32Array(n);
    for (var i = 0; i < n; i++) {
      var gx = clampCell(Math.floor(coords[2 * i] / w0 * GRID));
      var gy = clampCell(Math.floor(coords[2 * i + 1] / h0 * GRID));
      out[i] = gy * GRID + gx;
    }
    return out;
  }

  function tileScores(map, cells) {
    var out = new Float32Array(cells.length);
    for (var i = 0; i < cells.length; i++) out[i] = map[cells[i]];
    return out;
  }

  // Cells covered by at least one tile: where the slide has tissue.
  function tissueCells(coords, level0, size0) {
    var mask = new Uint8Array(GRID * GRID), n = coords.length / 2, w0 = level0[0], h0 = level0[1];
    for (var i = 0; i < n; i++) {
      var x = coords[2 * i], y = coords[2 * i + 1];
      var ax = clampCell(Math.floor(x / w0 * GRID)), bx = clampCell(Math.ceil((x + size0) / w0 * GRID) - 1);
      var ay = clampCell(Math.floor(y / h0 * GRID)), by = clampCell(Math.ceil((y + size0) / h0 * GRID) - 1);
      for (var gy = ay; gy <= by; gy++) for (var gx = ax; gx <= bx; gx++) mask[gy * GRID + gx] = 1;
    }
    return mask;
  }

  // ---- the draw -------------------------------------------------------------------------------

  // Uniform numbers in (0, 1) from crypto.getRandomValues, which fills at most 65,536 bytes a call.
  function uniforms(n) {
    var out = new Float64Array(n), chunk = new Uint32Array(16384);
    for (var i = 0; i < n; i += chunk.length) {
      var m = Math.min(chunk.length, n - i), part = m === chunk.length ? chunk : chunk.subarray(0, m);
      scope.crypto.getRandomValues(part);
      for (var j = 0; j < m; j++) out[i + j] = (part[j] + 0.5) / 4294967296;
    }
    return out;
  }

  function gumbel(n) {
    var u = uniforms(n), g = new Float32Array(n);
    for (var i = 0; i < n; i++) g[i] = -Math.log(-Math.log(u[i]));
    return g;
  }

  // Indices of the k largest keys, largest first; ties go to the lower index.
  function topK(key, k) {
    var n = key.length, idx = new Uint32Array(n);
    for (var i = 0; i < n; i++) idx[i] = i;
    idx.sort(function (a, b) { return key[b] - key[a] || a - b; });
    return idx.slice(0, Math.min(k, n));
  }

  // Ixtli's draw. 'sample': the k largest score / T + Gumbel noise, which draws k tiles without
  // replacement with probability proportional to softmax(score / T). 'topk': the k best scores.
  function drawTiles(scores, k, rule, T, noise) {
    var n = scores.length, key = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var s = scores[i];
      key[i] = s === s ? (rule === 'sample' ? s / T + noise[i] : s) : -Infinity;
    }
    return topK(key, k);
  }

  function softmax(x) {
    var m = -Infinity, i, out = new Float64Array(x.length), sum = 0;
    for (i = 0; i < x.length; i++) if (x[i] > m) m = x[i];
    for (i = 0; i < x.length; i++) { out[i] = Math.exp(x[i] - m); sum += out[i]; }
    for (i = 0; i < x.length; i++) out[i] /= sum;
    return out;
  }

  function argmax(x) {
    var b = 0;
    for (var i = 1; i < x.length; i++) if (x[i] > x[b]) b = i;
    return b;
  }

  // ---- statistics -----------------------------------------------------------------------------

  function pearson(a, b) {
    var n = Math.min(a.length, b.length), ma = 0, mb = 0, i;
    for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    var sab = 0, saa = 0, sbb = 0;
    for (i = 0; i < n; i++) {
      var da = a[i] - ma, db = b[i] - mb;
      sab += da * db; saa += da * da; sbb += db * db;
    }
    return sab / Math.sqrt(saa * sbb);
  }

  function maxAbsDiff(a, b) {
    var m = 0;
    for (var i = 0; i < Math.min(a.length, b.length); i++) m = Math.max(m, Math.abs(a[i] - b[i]));
    return m;
  }

  // Low and high quantiles of the map over the cells of mask (all cells when mask is null).
  function range(map, mask, lo, hi) {
    var vals = [];
    for (var i = 0; i < map.length; i++) if ((!mask || mask[i]) && map[i] === map[i]) vals.push(map[i]);
    if (!vals.length) return [0, 1];
    vals.sort(function (a, b) { return a - b; });
    var a = vals[Math.floor(lo * (vals.length - 1))], b = vals[Math.floor(hi * (vals.length - 1))];
    return b > a ? [a, b] : [a - 1, a + 1];
  }

  // Otsu threshold of values in [0, 1].
  function otsu(values, mask) {
    var bins = 256, hist = new Float64Array(bins), total = 0, i;
    for (i = 0; i < values.length; i++) {
      if (mask && !mask[i]) continue;
      var v = Math.max(0, Math.min(1, values[i]));
      hist[Math.min(bins - 1, Math.floor(v * bins))]++; total++;
    }
    var sum = 0;
    for (i = 0; i < bins; i++) sum += i * hist[i];
    var wB = 0, sumB = 0, best = 0, t = 0;
    for (i = 0; i < bins; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; t = i; }
    }
    return (t + 1) / bins;
  }

  // Tissue on a size x size RGBA picture of a slide, per grid cell: colourful (saturation above an
  // Otsu threshold, kept within 0.04 to 0.2) and neither white glass nor black marks.
  function tissueFromImage(rgba, size) {
    var n = GRID * GRID, sat = new Float32Array(n), val = new Float32Array(n), cnt = new Float32Array(n);
    for (var y = 0; y < size; y++) {
      var row = Math.min(GRID - 1, Math.floor(y * GRID / size)) * GRID;
      for (var x = 0; x < size; x++) {
        var p = (y * size + x) * 4, r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        var c = row + Math.min(GRID - 1, Math.floor(x * GRID / size));
        sat[c] += mx ? (mx - mn) / mx : 0; val[c] += mx / 255; cnt[c]++;
      }
    }
    for (var i = 0; i < n; i++) { sat[i] /= cnt[i]; val[i] /= cnt[i]; }
    var t = Math.max(0.04, Math.min(0.2, otsu(sat))), mask = new Uint8Array(n), count = 0;
    for (i = 0; i < n; i++) if (sat[i] > t && val[i] > 0.15) { mask[i] = 1; count++; }
    return { mask: mask, count: count, threshold: t };
  }

  // The k highest cells of map inside mask, highest first, at least gap cells apart along x or y,
  // so that the marks spread over the slide instead of piling up on one peak (gap 1: plain top-k).
  function topCells(map, mask, k, gap) {
    var order = [], i;
    gap = Math.max(1, gap || 1);
    for (i = 0; i < map.length; i++) if (mask[i] && map[i] === map[i]) order.push(i);
    order.sort(function (a, b) { return map[b] - map[a] || a - b; });
    var taken = new Uint8Array(map.length), out = [];
    for (var j = 0; j < order.length && out.length < k; j++) {
      var c = order[j];
      if (taken[c]) continue;
      out.push(c);
      var x = c % GRID, y = (c - x) / GRID;
      for (var yy = Math.max(0, y - gap + 1); yy <= Math.min(GRID - 1, y + gap - 1); yy++) {
        for (var xx = Math.max(0, x - gap + 1); xx <= Math.min(GRID - 1, x + gap - 1); xx++) taken[yy * GRID + xx] = 1;
      }
    }
    return out;
  }

  // ---- colours --------------------------------------------------------------------------------

  // Viridis, a perceptually uniform colour map that also reads in grey and for colour-blind eyes.
  var VIRIDIS = ['#440154', '#482475', '#414487', '#355f8d', '#2a788e', '#21918c', '#22a884',
    '#44bf70', '#7ad151', '#bddf26', '#fde725'];
  var LUT = null;
  function viridis() {
    if (LUT) return LUT;
    var stops = VIRIDIS.map(function (h) {
      return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    });
    LUT = new Uint8Array(256 * 3);
    for (var i = 0; i < 256; i++) {
      var t = i / 255 * (stops.length - 1), j = Math.min(stops.length - 2, Math.floor(t)), f = t - j;
      for (var c = 0; c < 3; c++) LUT[3 * i + c] = Math.round(stops[j][c] + (stops[j + 1][c] - stops[j][c]) * f);
    }
    return LUT;
  }

  // RGBA pixels of a GRID x GRID heat map: viridis between lo and hi, transparent outside mask.
  // Low scores are also more transparent, so the tissue under them stays visible.
  function heatPixels(map, mask, lo, hi) {
    var lut = viridis(), px = new Uint8ClampedArray(GRID * GRID * 4), span = hi - lo || 1;
    for (var i = 0; i < GRID * GRID; i++) {
      if (mask && !mask[i]) continue;
      var t = Math.max(0, Math.min(1, (map[i] - lo) / span)), j = Math.round(t * 255) * 3;
      px[4 * i] = lut[j]; px[4 * i + 1] = lut[j + 1]; px[4 * i + 2] = lut[j + 2];
      px[4 * i + 3] = Math.round(255 * (0.4 + 0.6 * t));
    }
    return px;
  }

  // ---- byte ranges ----------------------------------------------------------------------------

  // Groups byte ranges {start, end (exclusive)} into requests: a range joins the previous request
  // when the gap is at most maxGap bytes and the request stays within maxSpan bytes.
  function mergeRanges(items, maxGap, maxSpan) {
    var sorted = items.slice().sort(function (a, b) { return a.start - b.start; });
    var groups = [], cur = null;
    sorted.forEach(function (it) {
      if (cur && it.start - cur.end <= maxGap && Math.max(cur.end, it.end) - cur.start <= maxSpan) {
        cur.items.push(it);
        cur.end = Math.max(cur.end, it.end);
      } else {
        cur = { start: it.start, end: it.end, items: [it] };
        groups.push(cur);
      }
    });
    return groups;
  }

  // ---- words and numbers ----------------------------------------------------------------------

  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }

  function fmtProb(p) {
    if (!(p >= 0)) return '\u2013';
    var v = p * 100;
    if (v > 0 && v < 0.05) return '<0.1%';
    if (v < 100 && v >= 99.95) return '>99.9%';
    return v.toFixed(1) + '%';
  }

  // Share of tiles read: one decimal from 1%, two significant digits below.
  function fmtShare(k, n) {
    var v = 100 * k / n;
    return (v >= 1 ? v.toFixed(1) : String(Number(v.toPrecision(2)))) + '%';
  }

  function fmtBytes(b) {
    if (b >= 1e6) return (b / 1e6).toFixed(b >= 1e7 ? 0 : 1) + ' MB';
    if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
    return b + ' bytes';
  }

  function fmtMs(ms) {
    if (ms < 1000) return Math.max(1, Math.round(ms)) + ' ms';
    return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  }

  // A short name for a slide: the TCGA patient barcode, or "Patient 093, node 4".
  function slideName(id) {
    var m = /^patient_(\d+)_node_(\d+)$/.exec(id);
    if (m) return 'Patient ' + m[1] + ', node ' + m[2];
    if (/^TCGA-/.test(id)) return id.split('-').slice(0, 3).join('-');
    return id;
  }

  scope.IxtliLib = {
    GRID: GRID,
    resolveDataUrl: resolveDataUrl,
    decodeF16: decodeF16,
    dequantize: dequantize,
    tileCells: tileCells,
    tileScores: tileScores,
    tissueCells: tissueCells,
    uniforms: uniforms,
    gumbel: gumbel,
    topK: topK,
    drawTiles: drawTiles,
    softmax: softmax,
    argmax: argmax,
    pearson: pearson,
    maxAbsDiff: maxAbsDiff,
    range: range,
    otsu: otsu,
    tissueFromImage: tissueFromImage,
    topCells: topCells,
    VIRIDIS: VIRIDIS,
    heatPixels: heatPixels,
    mergeRanges: mergeRanges,
    fmtInt: fmtInt,
    fmtProb: fmtProb,
    fmtShare: fmtShare,
    fmtBytes: fmtBytes,
    fmtMs: fmtMs,
    slideName: slideName
  };
})(self);
