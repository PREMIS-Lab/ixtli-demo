/* The slide view of the Try page: a picture with a canvas on top that shows the score map (heat),
   boxes (the drawn tiles, or the best spots of an image) and one highlighted tile. */
(function (scope) {
  'use strict';

  var GRID = scope.IxtliLib.GRID;

  function makeStage(root, opts) {
    opts = opts || {};
    var img = root.querySelector('img'), canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
    var heat = document.createElement('canvas');
    heat.width = heat.height = GRID;
    var hctx = heat.getContext('2d');
    var s = { boxes: [], hover: -1, heatOn: true, alpha: 0.55, heatPx: null, dpr: 1, minBox: opts.minBox || 6 };
    var accent = '#2370cd';

    function readAccent() {
      var v = getComputedStyle(root).getPropertyValue('--accent').trim();
      if (v) accent = v;
    }

    function setImage(src, w, h, alt) {
      root.style.setProperty('--ar', String(w / h));
      img.alt = alt || '';
      if (src && img.getAttribute('src') !== src) img.setAttribute('src', src);
    }

    function setHeat(px) {
      if (px === s.heatPx) return;
      s.heatPx = px;
      if (px) hctx.putImageData(new ImageData(px, GRID, GRID), 0, 0);
      draw();
    }

    function setBoxes(boxes) { s.boxes = boxes || []; draw(); }
    function setHover(tile) { if (tile !== s.hover) { s.hover = tile; draw(); } }
    function setHeatOn(on) { s.heatOn = on; draw(); }
    function setAlpha(a) { s.alpha = a; draw(); }

    function resize() {
      var r = root.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 3);
      var w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      s.dpr = dpr;
      if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; }
      draw();
      if (opts.onResize) opts.onResize();
    }

    // A tile's rectangle in canvas pixels, grown to a minimum size so that small tiles stay visible.
    function rect(b) {
      var W = canvas.width, H = canvas.height, m = s.minBox * s.dpr;
      var x = b.x0 * W, y = b.y0 * H, w = (b.x1 - b.x0) * W, h = (b.y1 - b.y0) * H;
      if (w < m) { x -= (m - w) / 2; w = m; }
      if (h < m) { y -= (m - h) / 2; h = m; }
      return [x, y, w, h];
    }

    function draw() {
      var W = canvas.width, H = canvas.height, d = s.dpr, i, q;
      ctx.clearRect(0, 0, W, H);
      if (s.heatPx && s.heatOn && s.alpha > 0) {
        ctx.save();
        ctx.globalAlpha = s.alpha;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(heat, 0, 0, W, H);
        ctx.restore();
      }
      ctx.lineWidth = d;
      ctx.strokeStyle = 'rgba(17, 17, 17, 0.9)';
      for (i = 0; i < s.boxes.length; i++) {
        q = rect(s.boxes[i]);
        ctx.fillStyle = 'rgba(255, 255, 255, ' + (0.15 + 0.85 * s.boxes[i].v).toFixed(3) + ')';
        ctx.fillRect(q[0], q[1], q[2], q[3]);
        ctx.strokeRect(q[0] + d / 2, q[1] + d / 2, q[2] - d, q[3] - d);
      }
      for (i = 0; s.hover >= 0 && i < s.boxes.length; i++) {
        if (s.boxes[i].tile !== s.hover) continue;
        q = rect(s.boxes[i]);
        var pad = 3 * d;
        ctx.lineWidth = 5 * d;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.strokeRect(q[0] - pad, q[1] - pad, q[2] + 2 * pad, q[3] + 2 * pad);
        ctx.lineWidth = 2.5 * d;
        ctx.strokeStyle = accent;
        ctx.strokeRect(q[0] - pad, q[1] - pad, q[2] + 2 * pad, q[3] + 2 * pad);
      }
    }

    // The box nearest to a point given in client coordinates; slack (CSS pixels) widens the boxes.
    function hit(clientX, clientY, slack) {
      var r = canvas.getBoundingClientRect(), d = s.dpr, best = null, bestD = Infinity;
      var px = (clientX - r.left) * d, py = (clientY - r.top) * d, sl = slack * d;
      for (var i = s.boxes.length - 1; i >= 0; i--) {
        var q = rect(s.boxes[i]);
        if (px < q[0] - sl || px > q[0] + q[2] + sl || py < q[1] - sl || py > q[1] + q[3] + sl) continue;
        var dx = px - (q[0] + q[2] / 2), dy = py - (q[1] + q[3] / 2);
        if (dx * dx + dy * dy < bestD) { bestD = dx * dx + dy * dy; best = s.boxes[i]; }
      }
      return best;
    }

    // Centre and half size of a box, in CSS pixels from the top left of the picture.
    function center(box) {
      var q = rect(box), d = s.dpr;
      return { x: (q[0] + q[2] / 2) / d, y: (q[1] + q[3] / 2) / d, half: Math.max(q[2], q[3]) / 2 / d };
    }

    if (opts.onPoint) {
      canvas.addEventListener('pointermove', function (ev) {
        if (ev.pointerType !== 'touch') opts.onPoint(hit(ev.clientX, ev.clientY, 2), false);
      });
      canvas.addEventListener('pointerleave', function (ev) {
        if (ev.pointerType !== 'touch') opts.onPoint(null, false);
      });
      canvas.addEventListener('click', function (ev) {
        opts.onPoint(hit(ev.clientX, ev.clientY, ev.pointerType === 'mouse' ? 2 : 10), true);
      });
    }

    readAccent();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onScheme = function () { readAccent(); draw(); };
      if (mq.addEventListener) mq.addEventListener('change', onScheme); else if (mq.addListener) mq.addListener(onScheme);
    }
    if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(root);
    else window.addEventListener('resize', resize);
    resize();

    return {
      setImage: setImage, setHeat: setHeat, setBoxes: setBoxes, setHover: setHover,
      setHeatOn: setHeatOn, setAlpha: setAlpha, center: center, canvas: canvas
    };
  }

  scope.IxtliStage = { make: makeStage };
})(self);
