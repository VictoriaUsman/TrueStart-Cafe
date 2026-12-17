// Daily line chart (Master ROAS, AOV ...): smooth curves, a scale that fits the data, a
// legend, a hover guide per day and a labelled latest point. Pure SVG, no dependencies.
//
// Used in the browser (window.drawRoasChart / window.drawLineChart) and on the server
// (require). The defaults format values as ROAS; pass format/formatTick/unit for others.
(function (root) {
  var W = 1000, H = 330, PL = 46, PR = 54, PT = 34, PB = 30;
  var INK = '#17191b', PREV = '#c6a12b', YELLOW = '#ffcb05';

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // Pick a round axis maximum and step so ticks land on clean numbers (1x, 2x ... or
  // 0.5x, 1x ...) and no value is ever clipped, whatever the data.
  function niceScale(maxValue) {
    var top = isNum(maxValue) && maxValue > 0 ? maxValue : 1;
    var raw = top / 4;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var steps = [1, 2, 2.5, 5, 10];
    var step = mag * 10;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * mag >= raw) { step = steps[i] * mag; break; }
    }
    return { max: Math.ceil(top / step - 1e-9) * step, step: step };
  }

  // Split the series into runs of consecutive known days. A null is a day the source
  // cannot answer for; the line must break there, never drop to zero.
  function segments(values, toPoint) {
    var runs = [];
    var run = [];
    values.forEach(function (v, i) {
      if (!isNum(v)) { if (run.length) runs.push(run); run = []; return; }
      run.push(toPoint(i, v));
    });
    if (run.length) runs.push(run);
    return runs;
  }

  // Monotone cubic (Fritsch-Carlson) curve through the points: smooth, but it never
  // overshoots, so a curve cannot dip below a real low or invent a peak between days.
  function curve(points) {
    var n = points.length;
    if (n < 2) return '';
    var d = 'M' + points[0][0].toFixed(1) + ' ' + points[0][1].toFixed(1);
    if (n === 2) return d + ' L' + points[1][0].toFixed(1) + ' ' + points[1][1].toFixed(1);
    var dx = [], slope = [], m = [];
    for (var i = 0; i < n - 1; i++) {
      dx[i] = points[i + 1][0] - points[i][0];
      slope[i] = (points[i + 1][1] - points[i][1]) / dx[i];
    }
    m[0] = slope[0];
    m[n - 1] = slope[n - 2];
    for (i = 1; i < n - 1; i++) {
      m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
    }
    for (i = 0; i < n - 1; i++) {
      if (slope[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      var a = m[i] / slope[i], b = m[i + 1] / slope[i], s = a * a + b * b;
      if (s > 9) { var t = 3 / Math.sqrt(s); m[i] = t * a * slope[i]; m[i + 1] = t * b * slope[i]; }
    }
    for (i = 0; i < n - 1; i++) {
      var x0 = points[i][0], y0 = points[i][1], x1 = points[i + 1][0], y1 = points[i + 1][1];
      d += ' C' + (x0 + dx[i] / 3).toFixed(1) + ' ' + (y0 + m[i] * dx[i] / 3).toFixed(1) + ' ' +
        (x1 - dx[i] / 3).toFixed(1) + ' ' + (y1 - m[i + 1] * dx[i] / 3).toFixed(1) + ' ' +
        x1.toFixed(1) + ' ' + y1.toFixed(1);
    }
    return d;
  }

  function buildSvg(opts) {
    var cur = opts.current || [];
    var prev = opts.previous || [];
    var labels = opts.labels || [];
    var fmt = opts.format || function (x) { return x.toFixed(2) + 'x'; };
    var fmtTick = opts.formatTick || function (x) { return (Math.round(x * 100) / 100) + 'x'; };
    var unit = opts.unit == null ? 'ROAS' : opts.unit;
    var name = opts.name || 'Daily blended ROAS';
    var fillId = opts.id || 'lineFill';
    var n = cur.length;
    var known = cur.concat(prev).filter(isNum);
    if (n === 0 || !cur.some(isNum)) {
      return '<div class="note" style="font-size:12.5px">' + (opts.emptyMessage || 'No daily ROAS data in this range.') + '</div>';
    }

    var scale = niceScale(Math.max.apply(null, known));
    var plotH = H - PT - PB;
    var plotW = W - PL - PR;
    var bottom = PT + plotH;
    var xAt = function (i) { return PL + (n <= 1 ? plotW / 2 : plotW * i / (n - 1)); };
    var yAt = function (v) { return PT + plotH * (1 - v / scale.max); };
    var toPoint = function (i, v) { return [xAt(i), yAt(v)]; };

    var grid = '';
    for (var v = 0; v <= scale.max + 1e-9; v += scale.step) {
      var y = yAt(v).toFixed(1);
      var text = fmtTick(v);
      grid += '<line x1="' + PL + '" y1="' + y + '" x2="' + (W - PR) + '" y2="' + y + '" stroke="' + (v === 0 ? '#dfe3e7' : '#eef0f3') + '"/>' +
        '<text x="' + (PL - 8) + '" y="' + (+y + 3.5) + '" text-anchor="end" font-size="11" fill="#9aa0aa">' + text + '</text>';
    }

    var xl = '';
    var step = Math.ceil(n / 8);
    labels.forEach(function (lab, i) {
      // Keep the final label, and drop a regular tick that would crowd it.
      if (i < n && ((i % step === 0 && n - 1 - i >= Math.ceil(step / 2)) || i === n - 1)) {
        xl += '<text x="' + xAt(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10.5" fill="#9aa0aa">' + esc(lab) + '</text>';
      }
    });

    var runs = segments(cur, toPoint);
    var area = runs.filter(function (r) { return r.length > 1; }).map(function (r) {
      return '<path d="' + curve(r) + ' L' + r[r.length - 1][0].toFixed(1) + ' ' + bottom + ' L' + r[0][0].toFixed(1) + ' ' + bottom + ' Z" fill="url(#' + fillId + ')"/>';
    }).join('');
    var line = runs.filter(function (r) { return r.length > 1; }).map(function (r) {
      return '<path d="' + curve(r) + '" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
    }).join('');

    // A known day with no known neighbour has no line to ride on; show it as a dot.
    var solo = function (rs, color) {
      return rs.filter(function (r) { return r.length === 1; }).map(function (r) {
        return '<circle class="rc-solo" cx="' + r[0][0].toFixed(1) + '" cy="' + r[0][1].toFixed(1) + '" r="3.2" fill="' + color + '" stroke="#fff" stroke-width="1.5" pointer-events="none"/>';
      }).join('');
    };
    var prevKnown = prev.length === n && prev.some(isNum);
    var prevLine = prevKnown ? segments(prev, toPoint).filter(function (r) { return r.length > 1; }).map(function (r) {
      return '<path d="' + curve(r) + '" fill="none" stroke="' + PREV + '" stroke-width="2" stroke-dasharray="6 5" stroke-linecap="round"/>';
    }).join('') + solo(segments(prev, toPoint), PREV) : '';

    // One hover column per day: a guide line, the dot, and a plain-language tooltip.
    var colW = n <= 1 ? plotW : plotW / (n - 1);
    var hover = '';
    cur.forEach(function (val, i) {
      if (!isNum(val)) return;
      var x = xAt(i).toFixed(1), py = yAt(val).toFixed(1);
      var tip = (labels[i] != null ? labels[i] : '') + ': ' + fmt(val) + (unit ? ' ' + unit : '');
      if (prevKnown && isNum(prev[i])) tip += ' (previous period ' + fmt(prev[i]) + ')';
      hover += '<g class="rc-day">' +
        '<rect x="' + (xAt(i) - colW / 2).toFixed(1) + '" y="' + PT + '" width="' + colW.toFixed(1) + '" height="' + plotH + '" fill="transparent"/>' +
        '<line class="rc-guide" x1="' + x + '" y1="' + PT + '" x2="' + x + '" y2="' + bottom + '"/>' +
        '<circle class="rc-dot" cx="' + x + '" cy="' + py + '" r="4.5"/>' +
        '<title>' + esc(tip) + '</title></g>';
    });

    // Label the latest day so "where are we now" needs no hovering.
    var lastIdx = -1;
    cur.forEach(function (val, i) { if (isNum(val)) lastIdx = i; });
    var lx = xAt(lastIdx), ly = yAt(cur[lastIdx]);
    var latest = '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="5" fill="' + INK + '" stroke="#fff" stroke-width="2" pointer-events="none"/>' +
      '<text x="' + (lx + 10).toFixed(1) + '" y="' + (ly + 4).toFixed(1) + '" font-size="12.5" font-weight="700" fill="' + INK + '" pointer-events="none">' + esc(fmt(cur[lastIdx])) + '</text>';

    var lgX = PL;
    var legend = '<line x1="' + lgX + '" y1="14" x2="' + (lgX + 22) + '" y2="14" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round"/>' +
      '<text x="' + (lgX + 28) + '" y="18" font-size="11.5" fill="#4b5359">This period</text>' +
      (prevKnown ? '<line x1="' + (lgX + 112) + '" y1="14" x2="' + (lgX + 134) + '" y2="14" stroke="' + PREV + '" stroke-width="2" stroke-dasharray="6 5" stroke-linecap="round"/>' +
        '<text x="' + (lgX + 140) + '" y="18" font-size="11.5" fill="#4b5359">Previous period</text>' : '');

    var defs = '<defs><linearGradient id="' + fillId + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + YELLOW + '" stop-opacity=".30"/><stop offset="1" stop-color="' + YELLOW + '" stop-opacity="0"/></linearGradient></defs>';

    return '<svg class="line-chart" viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" role="img" ' +
      'aria-label="' + esc(name) + ', latest ' + esc(fmt(cur[lastIdx])) + '">' +
      defs + grid + legend + area + prevLine + line + solo(runs, INK) + hover + latest + xl + '</svg>';
  }

  function drawLineChart(el, opts) {
    if (el) el.innerHTML = buildSvg(opts);
  }

  var api = { drawLineChart: drawLineChart, drawRoasChart: drawLineChart, buildSvg: buildSvg, niceScale: niceScale, curve: curve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) { root.drawRoasChart = drawLineChart; root.drawLineChart = drawLineChart; }
})(typeof window !== 'undefined' ? window : null);
