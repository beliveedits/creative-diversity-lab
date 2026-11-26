/*
 * Creative Diversity Lab - MIT licence.
 * Runs entirely inside the page. Files are read with the browser's own decoders, shrunk to 32x32
 * fingerprints and compared in memory. Nothing is uploaded, stored or sent anywhere.
 * The score is our own estimate of how different your creatives look. It is not Meta's score.
 */
(function () {
  'use strict';

  var SIZE = 32;
  var MAX_FILES = 60;
  var WEIGHTS = { ncc: 0.30, hist: 0.25, dhash: 0.20, layout: 0.25 };
  var DIM_WEIGHTS = { concept: 0.50, hook: 0.20, format: 0.15, length: 0.10, palette: 0.05 };
  var HOOK_FRAME_WEIGHT = 0.35;
  var ANGLES = ['Problem / pain', 'Social proof', 'Demo / how it works', 'Offer / discount', 'Comparison', 'Testimonial / UGC', 'Education / tips', 'Founder story'];
  var HOOK_IDEAS = [
    'Open on the result: a number, a before and after, or the finished outcome',
    'Open on the problem in the customer\'s own words',
    'Open on the product doing the job in the first second',
    'Open on a person speaking straight to camera',
    'Open on a bold claim, then show the proof',
    'Open on a mistake most people in your market make'
  ];

  var state = { items: [], ok: [], S: [], HS: [], groups: [], hookGroups: [], sens: 0.72, target: 8, tags: {}, csv: null, result: null, busy: false };

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function fmtTime(s) { s = Math.round(s); var m = Math.floor(s / 60), r = s % 60; return m + ':' + (r < 10 ? '0' : '') + r; }
  function letters(i) { var s = ''; i++; while (i > 0) { var r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function reducedMotion() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function baseName(n) { return n.replace(/\.[A-Za-z0-9]{2,5}$/, ''); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /* ---------- fingerprints ---------- */
  var work = document.createElement('canvas');
  work.width = work.height = 96;
  var wctx = work.getContext('2d', { willReadFrequently: true });

  // Centre square of the source, shrunk to 32x32 by plain averaging (3x3 blocks of a 96px draw).
  function rgb32(src, sw, sh) {
    var s = Math.min(sw, sh), sx = (sw - s) / 2, sy = (sh - s) / 2;
    wctx.imageSmoothingEnabled = true;
    wctx.imageSmoothingQuality = 'high';
    wctx.clearRect(0, 0, 96, 96);
    wctx.drawImage(src, sx, sy, s, s, 0, 0, 96, 96);
    var d = wctx.getImageData(0, 0, 96, 96).data;
    var out = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (var y = 0; y < SIZE; y++) {
      for (var x = 0; x < SIZE; x++) {
        var r = 0, g = 0, b = 0;
        for (var dy = 0; dy < 3; dy++) for (var dx = 0; dx < 3; dx++) {
          var p = ((y * 3 + dy) * 96 + x * 3 + dx) * 4;
          r += d[p]; g += d[p + 1]; b += d[p + 2];
        }
        var o = (y * SIZE + x) * 4;
        out[o] = r / 9; out[o + 1] = g / 9; out[o + 2] = b / 9; out[o + 3] = 255;
      }
    }
    return out;
  }

  function describe(px) {
    var n = SIZE * SIZE, gray = new Float32Array(n), hist = new Float32Array(64);
    var sr = 0, sg = 0, sb = 0, i, x, y;
    for (i = 0; i < n; i++) {
      var r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      hist[(r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)]++;
      sr += r; sg += g; sb += b;
    }
    for (i = 0; i < 64; i++) hist[i] /= n;

    // 16x16 grey, zero-mean, unit length: a dot product of two of these is the correlation of the pictures.
    var g16 = new Float32Array(256), mean = 0;
    for (y = 0; y < 16; y++) for (x = 0; x < 16; x++) {
      var v = (gray[2 * y * SIZE + 2 * x] + gray[2 * y * SIZE + 2 * x + 1] + gray[(2 * y + 1) * SIZE + 2 * x] + gray[(2 * y + 1) * SIZE + 2 * x + 1]) / 4;
      g16[y * 16 + x] = v; mean += v;
    }
    mean /= 256;
    var norm = 0;
    for (i = 0; i < 256; i++) { g16[i] -= mean; norm += g16[i] * g16[i]; }
    norm = Math.sqrt(norm);
    var flat = norm < 1.5;
    if (!flat) for (i = 0; i < 256; i++) g16[i] /= norm;

    // 64-bit difference hash: 9x8 grid, is each cell brighter than its right neighbour.
    var cell = new Float32Array(72);
    for (y = 0; y < 8; y++) for (x = 0; x < 9; x++) {
      var x0 = Math.floor(x * SIZE / 9), x1 = Math.max(x0 + 1, Math.floor((x + 1) * SIZE / 9));
      var y0 = Math.floor(y * SIZE / 8), y1 = Math.max(y0 + 1, Math.floor((y + 1) * SIZE / 8));
      var t = 0, c = 0;
      for (var yy = y0; yy < y1; yy++) for (var xx = x0; xx < x1; xx++) { t += gray[yy * SIZE + xx]; c++; }
      cell[y * 9 + x] = t / c;
    }
    var dh = new Uint8Array(64);
    for (y = 0; y < 8; y++) for (x = 0; x < 8; x++) dh[y * 8 + x] = cell[y * 9 + x] > cell[y * 9 + x + 1] ? 1 : 0;

    // 4x4 layout: average brightness and edge strength in each tile.
    var layout = new Float32Array(32);
    for (var ty = 0; ty < 4; ty++) for (var tx = 0; tx < 4; tx++) {
      var lum = 0, edge = 0, k = 0;
      for (y = ty * 8; y < ty * 8 + 8; y++) for (x = tx * 8; x < tx * 8 + 8; x++) {
        lum += gray[y * SIZE + x];
        var ex = x + 1 < SIZE ? Math.abs(gray[y * SIZE + x + 1] - gray[y * SIZE + x]) : 0;
        var ey = y + 1 < SIZE ? Math.abs(gray[(y + 1) * SIZE + x] - gray[y * SIZE + x]) : 0;
        edge += ex + ey; k++;
      }
      layout[(ty * 4 + tx) * 2] = lum / k / 255;
      layout[(ty * 4 + tx) * 2 + 1] = Math.min(1, edge / k / 255 * 2);
    }
    return { g16: g16, flat: flat, mean: mean, hist: hist, dh: dh, layout: layout, rgb: [sr / n, sg / n, sb / n] };
  }

  function frameSim(a, b) {
    var ncc, i;
    if (a.flat || b.flat) ncc = (a.flat && b.flat) ? 1 - Math.abs(a.mean - b.mean) / 255 : 0;
    else { var s = 0; for (i = 0; i < 256; i++) s += a.g16[i] * b.g16[i]; ncc = Math.max(0, s); }
    var h = 0;
    for (i = 0; i < 64; i++) h += Math.min(a.hist[i], b.hist[i]);
    var ham = 0;
    for (i = 0; i < 64; i++) if (a.dh[i] !== b.dh[i]) ham++;
    var dh = clamp(((1 - ham / 64) - 0.5) / 0.5, 0, 1);
    var m = 0;
    for (i = 0; i < 32; i++) m += Math.abs(a.layout[i] - b.layout[i]);
    var lay = Math.exp(-4 * m / 32);
    return WEIGHTS.ncc * ncc + WEIGHTS.hist * h + WEIGHTS.dhash * dh + WEIGHTS.layout * lay;
  }

  function setSim(X, Y) {
    if (!X.length || !Y.length) return 0;
    var s1 = 0, s2 = 0, i, j, best, v;
    for (i = 0; i < X.length; i++) { best = 0; for (j = 0; j < Y.length; j++) { v = frameSim(X[i], Y[j]); if (v > best) best = v; } s1 += best; }
    for (j = 0; j < Y.length; j++) { best = 0; for (i = 0; i < X.length; i++) { v = frameSim(X[i], Y[j]); if (v > best) best = v; } s2 += best; }
    return (s1 / X.length + s2 / Y.length) / 2;
  }
  function hookSim(A, B) {
    if (A.hook.length === B.hook.length) {
      var s = 0;
      for (var i = 0; i < A.hook.length; i++) s += frameSim(A.hook[i], B.hook[i]);
      return s / A.hook.length;
    }
    return setSim(A.hook, B.hook);
  }
  function bodySim(A, B) { return setSim(A.body, B.body); }
  function videoSim(A, B) { return HOOK_FRAME_WEIGHT * hookSim(A, B) + (1 - HOOK_FRAME_WEIGHT) * bodySim(A, B); }

  /* ---------- reading files ---------- */
  function isMedia(f) { return /^(video|image)\//.test(f.type) || /\.(mp4|m4v|mov|webm|mkv|jpe?g|png|webp|gif|avif|bmp)$/i.test(f.name); }
  function isVideoFile(f) { return /^video\//.test(f.type) || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name); }

  function thumbOf(src, sw, sh) {
    var m = 296, k = Math.min(1, m / Math.max(sw, sh));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    var x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.78);
  }

  function openVideo(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), v = document.createElement('video'), settled = false;
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      var timer = setTimeout(function () { fail('This file took too long to open. The browser may not support its codec.'); }, 15000);
      function fail(msg) { if (settled) return; settled = true; clearTimeout(timer); URL.revokeObjectURL(url); reject(new Error(msg)); }
      v.addEventListener('loadeddata', function () {
        if (settled) return;
        if (!isFinite(v.duration) || v.duration <= 0 || !v.videoWidth) { fail('Could not read the length or size of this video.'); return; }
        settled = true; clearTimeout(timer); resolve({ v: v, url: url });
      });
      v.addEventListener('error', function () { fail('Your browser cannot play this file (often HEVC or ProRes). Export an H.264 MP4 and try again.'); });
      v.src = url;
    });
  }
  function seek(v, t) {
    return new Promise(function (resolve) {
      var done = false;
      function fin() { if (done) return; done = true; clearTimeout(to); v.removeEventListener('seeked', fin); resolve(); }
      var to = setTimeout(fin, 6000);
      v.addEventListener('seeked', fin);
      v.currentTime = t;
    });
  }

  function readVideo(file, id) {
    return openVideo(file).then(function (o) {
      var v = o.v, d = v.duration, W = v.videoWidth, H = v.videoHeight;
      var hookT = [0.05, Math.min(1, d * 0.2), Math.min(2.2, d * 0.35)].map(function (t) { return clamp(t, 0.05, Math.max(0.05, d - 0.05)); });
      var bodyT = [0.15, 0.32, 0.5, 0.68, 0.86].map(function (p) { return clamp(d * p, 0.05, Math.max(0.05, d - 0.05)); });
      var it = { id: id, name: file.name, kind: 'video', dur: d, w: W, h: H, hook: [], body: [], thumb: '', rgb: [0, 0, 0] };
      var chain = Promise.resolve();
      function grab(t, list, wantThumb) {
        chain = chain.then(function () { return seek(v, t); }).then(function () {
          list.push(describe(rgb32(v, W, H)));
          if (wantThumb) it.thumb = thumbOf(v, W, H);
        });
      }
      hookT.forEach(function (t, i) { grab(t, it.hook, i === 1); });
      bodyT.forEach(function (t) { grab(t, it.body, false); });
      return chain.then(function () {
        if (!it.thumb) it.thumb = '';
        v.removeAttribute('src'); v.load(); URL.revokeObjectURL(o.url);
        return finishItem(it);
      }, function (e) { URL.revokeObjectURL(o.url); throw e; });
    });
  }

  function readImage(file, id) {
    var url = URL.createObjectURL(file);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Your browser cannot open this image. Export a JPG or PNG and try again.')); };
      img.src = url;
    }).then(function (img) {
      var W = img.naturalWidth, H = img.naturalHeight;
      if (!W || !H) throw new Error('This image has no readable size.');
      var f = describe(rgb32(img, W, H));
      var it = { id: id, name: file.name, kind: 'image', dur: 0, w: W, h: H, hook: [f], body: [f], thumb: thumbOf(img, W, H) };
      URL.revokeObjectURL(url);
      return finishItem(it);
    }, function (e) { URL.revokeObjectURL(url); throw e; });
  }

  function finishItem(it) {
    var r = 0, g = 0, b = 0, all = it.hook.concat(it.body);
    all.forEach(function (f) { r += f.rgb[0]; g += f.rgb[1]; b += f.rgb[2]; });
    it.rgb = [r / all.length, g / all.length, b / all.length];
    return it;
  }

  /* ---------- grouping ---------- */
  function cluster(S, n, T) {
    var cl = [], i, a, b;
    for (i = 0; i < n; i++) cl.push([i]);
    for (;;) {
      var best = -1, ba = -1, bb = -1;
      for (a = 0; a < cl.length; a++) for (b = a + 1; b < cl.length; b++) {
        var s = 0;
        for (i = 0; i < cl[a].length; i++) for (var j = 0; j < cl[b].length; j++) s += S[cl[a][i]][cl[b][j]];
        s /= cl[a].length * cl[b].length;
        if (s > best) { best = s; ba = a; bb = b; }
      }
      if (best < T || ba < 0) break;
      cl[ba] = cl[ba].concat(cl[bb]); cl.splice(bb, 1);
    }
    cl.forEach(function (c) { c.sort(function (x, y) { return x - y; }); });
    cl.sort(function (x, y) { return y.length - x.length || x[0] - y[0]; });
    return cl;
  }
  function effective(groups, n) {
    var s = 0;
    groups.forEach(function (g) { var p = g.length / n; s += p * p; });
    return s ? 1 / s : 0;
  }

  function computeMatrices() {
    var ok = state.ok, n = ok.length, i, j;
    state.S = []; state.HS = [];
    for (i = 0; i < n; i++) { state.S.push(new Array(n)); state.HS.push(new Array(n)); state.S[i][i] = 1; state.HS[i][i] = 1; }
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      var h = hookSim(ok[i], ok[j]), b = bodySim(ok[i], ok[j]);
      state.HS[i][j] = state.HS[j][i] = h;
      state.S[i][j] = state.S[j][i] = HOOK_FRAME_WEIGHT * h + (1 - HOOK_FRAME_WEIGHT) * b;
    }
  }

  function regroup() {
    var ok = state.ok, n = ok.length;
    state.groups = cluster(state.S, n, state.sens);
    state.hookGroups = cluster(state.HS, n, state.sens);
    state.groups.forEach(function (g, gi) {
      g.letter = letters(gi);
      g.forEach(function (idx, k) { ok[idx].group = g.letter; ok[idx].tag = g.letter + (k + 1); ok[idx].gsize = g.length; });
    });
    state.hookGroups.forEach(function (g, gi) { g.forEach(function (idx) { ok[idx].hookGroup = gi; }); });
    state.result = scoreBatch();
  }

  /* ---------- scoring ---------- */
  function formatBucket(it) {
    var r = it.w / it.h;
    return r < 0.7 ? '9:16' : r < 0.85 ? '4:5' : r <= 1.15 ? '1:1' : '16:9 or 1.91:1';
  }
  function lengthBucket(d) { return d <= 8 ? 'up to 8 s' : d <= 15 ? '9 to 15 s' : d <= 30 ? '16 to 30 s' : d <= 60 ? '31 to 60 s' : 'over 60 s'; }
  function paletteClass(rgb) {
    var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, v = mx, s = mx ? d / mx : 0, h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    if (v < 0.28) return 'dark';
    if (v > 0.78 && s < 0.22) return 'light';
    if (s < 0.14) return 'grey';
    if (h < 55 || h >= 335) return 'warm';
    if (h < 170) return 'green';
    if (h < 265) return 'cool';
    return 'purple or pink';
  }

  function scoreBatch() {
    var ok = state.ok, n = ok.length, target = state.target;
    var groups = state.groups, hookGroups = state.hookGroups;
    var res = { n: n, groupCount: groups.length, hookCount: hookGroups.length, dims: [], finds: [], recs: [], score: null, label: '' };
    if (n < 3) return res;

    var denom = Math.max(1, Math.min(n, target) - 1);
    var effC = effective(groups, n), effH = effective(hookGroups, n);
    var conceptV = clamp((effC - 1) / denom, 0, 1) * 100;
    var hookV = clamp((effH - 1) / denom, 0, 1) * 100;

    var fmts = {}, lens = {}, pal = {}, vids = 0;
    ok.forEach(function (it) {
      fmts[formatBucket(it) + ' ' + it.kind] = 1;
      pal[paletteClass(it.rgb)] = 1;
      if (it.kind === 'video') { vids++; lens[lengthBucket(it.dur)] = 1; }
    });
    var nf = Object.keys(fmts).length, nl = Object.keys(lens).length, np = Object.keys(pal).length;
    var formatV = clamp((nf - 1) / 3, 0, 1) * 100;
    var lengthV = vids >= 2 ? clamp((nl - 1) / 2, 0, 1) * 100 : null;
    var paletteV = clamp((np - 1) / 3, 0, 1) * 100;

    var biggest = groups[0].length;
    res.dims = [
      { key: 'concept', label: 'Concept groups', value: conceptV, why: plural(n, 'creative') + ' fall into ' + plural(groups.length, 'concept group') + '. That behaves like ' + effC.toFixed(1) + ' equal-sized groups. You asked for ' + target + '.' },
      { key: 'hook', label: 'Opening variety', value: hookV, why: 'The first seconds of your creatives form ' + plural(hookGroups.length, 'distinct opening') + '. Variety here is what stops people scrolling past a repeat.' },
      { key: 'format', label: 'Format mix', value: formatV, why: Object.keys(fmts).join(', ') + '.' },
      { key: 'length', label: 'Length mix', value: lengthV, why: vids >= 2 ? 'Video lengths used: ' + Object.keys(lens).join(', ') + '.' : 'Needs at least two videos, so it is left out of the score.' },
      { key: 'palette', label: 'Colour mix', value: paletteV, why: 'Overall colour feel across creatives: ' + Object.keys(pal).join(', ') + '.' }
    ];
    var wsum = 0, tot = 0;
    res.dims.forEach(function (d) { if (d.value !== null) { wsum += DIM_WEIGHTS[d.key]; tot += DIM_WEIGHTS[d.key] * d.value; } });
    res.score = Math.round(tot / wsum);
    res.label = res.score >= 70 ? 'High' : res.score >= 40 ? 'Medium' : 'Low';

    // findings
    res.finds.push({ lead: plural(n, 'creative') + ', ' + plural(groups.length, 'concept group') + '.', body: 'The largest group holds ' + biggest + ' (' + pct(biggest / n) + ' of the batch).' });
    var dupes = groups.filter(function (g) { return g.length > 1; });
    if (dupes.length) {
      var names = dupes.slice(0, 3).map(function (g) { return 'group ' + g.letter + ' (' + g.length + ' creatives)'; }).join(', ');
      res.finds.push({ lead: 'Near-duplicates.', body: names + (dupes.length > 3 ? ' and ' + (dupes.length - 3) + ' more' : '') + ' look like the same idea with small changes.' });
    } else {
      res.finds.push({ lead: 'No near-duplicates', body: 'at the current sensitivity. Every creative reads as its own idea.' });
    }
    res.finds.push({ lead: 'Openings.', body: 'The first seconds of ' + n + ' creatives collapse into ' + hookGroups.length + ' distinct hooks.' });
    var missing = [];
    if (!Object.keys(fmts).some(function (k) { return k.indexOf('9:16') === 0; })) missing.push('9:16');
    res.finds.push({ lead: 'Formats.', body: (missing.length ? 'No 9:16 creative in this batch. If you run Reels or Stories, add one. ' : '') + 'Mix used: ' + Object.keys(fmts).join(', ') + '.' });
    if (vids >= 2) res.finds.push({ lead: 'Length.', body: nl + ' length ' + (nl === 1 ? 'bucket' : 'buckets') + ' across ' + vids + ' videos' + (nl === 1 ? ': they are all ' + Object.keys(lens)[0] + '.' : '.') });

    // recommendations
    dupes.slice(0, 4).forEach(function (g) {
      var ids = g.map(function (idx) { return ok[idx].tag; }).join(', ');
      res.recs.push({ lead: 'Group ' + g.letter + ' repeats one idea (' + ids + ').', body: 'Keep the strongest one. Replace the others with a different angle or audience, not just a new headline or colour.' });
    });
    if (hookGroups.length < Math.min(n, target)) {
      res.recs.push({ lead: 'Rework the first three seconds on a few creatives.', body: 'Your openings look alike. Try ' + HOOK_IDEAS[0].toLowerCase() + ', or ' + HOOK_IDEAS[1].toLowerCase() + '.' });
    }
    if (missing.length) res.recs.push({ lead: 'Add a 9:16 vertical creative.', body: 'Vertical placements such as Reels and Stories reward full-screen vertical video. Confirm placements in Ads Manager.' });
    if (groups.length < target) res.recs.push({ lead: 'Make ' + plural(target - groups.length, 'more distinct concept') + ' to reach your target of ' + target + '.', body: 'See the next batch plan below for suggested angles, formats and openings.' });
    if (!res.recs.length) res.recs.push({ lead: 'The batch looks varied at this sensitivity.', body: 'Raise the sensitivity slider to see whether any creatives are only loosely different.' });
    return res;
  }

  /* ---------- tags, matrix, plan ---------- */
  function tagInfo() {
    var personas = [], seen = {}, untaggedPersona = false;
    state.ok.forEach(function (it) {
      var t = state.tags[it.id] || {};
      if (t.persona && t.persona.trim()) {
        var k = t.persona.trim().toLowerCase();
        if (!seen[k]) { seen[k] = 1; personas.push(t.persona.trim()); }
      } else if (t.angle) untaggedPersona = true;
    });
    var cols = personas.slice();
    if (!personas.length) cols = ['All creatives'];
    else if (untaggedPersona) cols.push('No audience');
    var rows = ANGLES.map(function (a) {
      var counts = cols.map(function (c) {
        return state.ok.filter(function (it) {
          var t = state.tags[it.id] || {};
          if (t.angle !== a) return false;
          var p = (t.persona || '').trim();
          if (!personas.length) return true;
          return c === 'No audience' ? !p : p.toLowerCase() === c.toLowerCase();
        }).length;
      });
      return { angle: a, counts: counts, total: counts.reduce(function (x, y) { return x + y; }, 0) };
    });
    var tagged = state.ok.filter(function (it) { return (state.tags[it.id] || {}).angle; }).length;
    return { personas: personas, cols: cols, rows: rows, tagged: tagged };
  }

  function buildPlan() {
    var r = state.result, n = state.ok.length;
    if (!r || n < 3) return 'Add at least three creatives to get a plan.';
    var info = tagInfo(), lines = [];
    var need = Math.max(0, state.target - r.groupCount);
    lines.push('NEXT BATCH PLAN (made on your device; our estimate, not Meta\'s score)');
    lines.push('Now: ' + plural(n, 'creative') + ' in ' + plural(r.groupCount, 'concept group') + '. Diversity estimate ' + r.score + ' (' + r.label + ').');
    lines.push('Target: ' + plural(state.target, 'distinct concept') + (need ? '. Make ' + plural(need, 'new concept') + '.' : '. You already have enough distinct concepts; spend the next round improving the weakest ones.'));
    var dup = state.groups.filter(function (g) { return g.length > 1; });
    if (dup.length) {
      lines.push('');
      lines.push('Rework or retire:');
      dup.forEach(function (g) {
        lines.push('- Group ' + g.letter + ': ' + g.map(function (i) { return state.ok[i].tag + ' ' + state.ok[i].name; }).join('; ') + '. Keep one.');
      });
    }
    var slots = Math.min(Math.max(need, dup.reduce(function (s, g) { return s + g.length - 1; }, 0)), 8);
    if (slots > 0) {
      var untested = info.rows.filter(function (x) { return x.total === 0; }).map(function (x) { return x.angle; });
      var usedAngles = info.rows.filter(function (x) { return x.total > 0; }).sort(function (a, b) { return a.total - b.total; }).map(function (x) { return x.angle; });
      var anglePool = untested.concat(usedAngles);
      var fmts = {};
      state.ok.forEach(function (it) { fmts[formatBucket(it) + ' ' + it.kind] = 1; });
      var wantFmt = [];
      if (!fmts['9:16 video']) wantFmt.push('9:16 video, 15 to 30 s');
      if (!fmts['1:1 video'] && !fmts['4:5 video']) wantFmt.push('4:5 video, 10 to 20 s');
      if (!fmts['1:1 image'] && !fmts['4:5 image']) wantFmt.push('4:5 static image');
      if (!wantFmt.length) wantFmt = ['9:16 video, 15 to 30 s', '4:5 video, 10 to 20 s', '1:1 image'];
      var aud = info.personas.length ? info.personas : ['an audience you have not targeted yet'];
      lines.push('');
      lines.push('Brief slots:');
      for (var s = 0; s < slots; s++) {
        lines.push((s + 1) + '. Angle: ' + anglePool[s % anglePool.length] + '. Audience: ' + aud[s % aud.length] + '. Format: ' + wantFmt[s % wantFmt.length] + '. Opening: ' + HOOK_IDEAS[s % HOOK_IDEAS.length] + '.');
      }
    }
    if (!info.tagged) lines.push('\nTip: tag each creative with its angle and audience in the table above and these slots will target the real gaps.');
    if (state.csv && state.csv.topGroupShare !== null && state.csv.topGroupShare > 0.6) lines.push('\nSpend: ' + pct(state.csv.topGroupShare) + ' of matched spend sits in one concept group. Spread tests across the new concepts.');
    lines.push('\nRe-run the Lab on the new batch before you launch it.');
    return lines.join('\n');
  }

  /* ---------- Ads Manager CSV ---------- */
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    var first = text.split(/\r?\n/, 1)[0] || '';
    var delim = [',', ';', '\t'].map(function (d) { return [d, first.split(d).length]; }).sort(function (a, b) { return b[1] - a[1]; })[0][0];
    var rows = [], row = [], field = '', q = false, i, c;
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); });
  }
  function toNumber(s) {
    s = String(s).replace(/[^\d.,-]/g, '');
    if (!s) return NaN;
    var lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (lc > -1) s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
    return parseFloat(s);
  }
  function norm(s) { return baseName(String(s)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  function analyseCsv(text) {
    var rows = parseCSV(text);
    if (rows.length < 2) return { error: 'The file has no data rows.' };
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var nameCol = -1, spendCol = -1;
    head.forEach(function (h, i) {
      if (nameCol < 0 && /^(ad name|ad creative name|creative name|ad)$/.test(h)) nameCol = i;
      if (spendCol < 0 && /^(amount spent|spend|cost|amount spent \(.*\))/.test(h)) spendCol = i;
    });
    if (nameCol < 0) head.forEach(function (h, i) { if (nameCol < 0 && h.indexOf('ad name') > -1) nameCol = i; });
    if (spendCol < 0) head.forEach(function (h, i) { if (spendCol < 0 && (h.indexOf('amount spent') > -1 || h.indexOf('spend') > -1)) spendCol = i; });
    if (nameCol < 0 || spendCol < 0) return { error: 'Could not find an "Ad name" and an "Amount spent" column. Export the Ads tab from Ads Manager with those columns.' };
    var ads = [];
    rows.slice(1).forEach(function (r) {
      var nm = (r[nameCol] || '').trim(), sp = toNumber(r[spendCol]);
      if (!nm || !isFinite(sp) || sp < 0) return;
      ads.push({ name: nm, spend: sp, key: norm(nm), group: null, item: null });
    });
    if (!ads.length) return { error: 'No rows with an ad name and a spend figure were found.' };
    return { ads: ads };
  }

  function matchCsv() {
    var c = state.csv;
    if (!c || !c.ads) return;
    var total = 0, matchedSpend = 0, byGroup = {}, matched = 0;
    c.ads.forEach(function (a) {
      total += a.spend; a.group = null; a.item = null;
      state.ok.forEach(function (it) {
        if (a.item) return;
        var k = norm(it.name);
        if (!k || !a.key) return;
        if (k === a.key || (k.length >= 4 && a.key.indexOf(k) > -1) || (a.key.length >= 4 && k.indexOf(a.key) > -1)) { a.item = it; a.group = it.group; }
      });
      if (a.item) { matched++; matchedSpend += a.spend; byGroup[a.group] = (byGroup[a.group] || 0) + a.spend; }
    });
    var sorted = c.ads.slice().sort(function (x, y) { return y.spend - x.spend; });
    var hhi = 0;
    c.ads.forEach(function (a) { var p = total ? a.spend / total : 0; hhi += p * p; });
    var topGroup = null, topGroupSpend = 0;
    Object.keys(byGroup).forEach(function (g) { if (byGroup[g] > topGroupSpend) { topGroupSpend = byGroup[g]; topGroup = g; } });
    c.total = total; c.matched = matched; c.matchedSpend = matchedSpend; c.sorted = sorted; c.effective = hhi ? 1 / hhi : 0;
    c.topAdShare = total ? sorted[0].spend / total : 0;
    c.top3Share = total ? sorted.slice(0, 3).reduce(function (s, a) { return s + a.spend; }, 0) / total : 0;
    c.topGroup = topGroup; c.byGroup = byGroup;
    c.topGroupShare = matchedSpend ? topGroupSpend / matchedSpend : null;
  }

  /* ---------- rendering ---------- */
  function setStatus(msg) { $('status').textContent = msg || ''; }
  function setBar(p) {
    var w = $('barwrap');
    if (p === null) { w.hidden = true; return; }
    w.hidden = false; $('bar').style.width = Math.round(clamp(p, 0, 1) * 100) + '%';
  }

  function renderSummary() {
    var r = state.result, box = $('summary');
    if (!r || r.score === null) {
      box.innerHTML = '<p class="empty">Add at least three readable creatives to get a diversity estimate. ' + plural(state.ok.length, 'creative') + ' read so far.</p>';
      return;
    }
    var cls = r.label === 'High' ? 'high' : r.label === 'Medium' ? 'med' : 'low';
    box.innerHTML = '<div class="summary"><div class="dial"><div class="n">' + r.score + '</div><span class="lab ' + cls + '">' + r.label + ' diversity</span>' +
      '<small>Our estimate from how different your creatives look. It is not Meta\'s score.</small></div>' +
      '<ul class="finds">' + r.finds.map(function (f) { return '<li><b>' + esc(f.lead) + '</b> ' + esc(f.body) + '</li>'; }).join('') + '</ul></div>';
  }

  function ringPath(w, h, seed) {
    var rnd = mulberry(seed), n = 26, pts = [], cx = w / 2, cy = h / 2, rx = w / 2 - 4, ry = h / 2 - 4, a0 = rnd() * 6.28, i;
    for (i = 0; i <= n + 2; i++) {
      var a = a0 + i / n * 6.2832 * 1.03, j = 1 + (rnd() - 0.5) * 0.04 + i / (n + 2) * 0.05;
      pts.push([cx + Math.cos(a) * rx * j, cy + Math.sin(a) * ry * j]);
    }
    var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    for (i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      d += ' Q' + pts[i][0].toFixed(1) + ' ' + pts[i][1].toFixed(1) + ' ' + mx.toFixed(1) + ' ' + my.toFixed(1);
    }
    return d;
  }
  function drawRings() {
    var boxes = document.querySelectorAll('.frames[data-ring]');
    Array.prototype.forEach.call(boxes, function (box) {
      var old = box.querySelector('svg.grease');
      if (old) old.remove();
      var w = box.clientWidth + 20, h = box.clientHeight + 20;
      if (w < 40 || h < 40) return;
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'grease'); svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('aria-hidden', 'true');
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', ringPath(w, h, parseInt(box.getAttribute('data-ring'), 10) + 7));
      svg.appendChild(p); box.appendChild(svg);
    });
  }

  function frameCard(it) {
    var meta = (it.kind === 'video' ? fmtTime(it.dur) + ' · ' : '') + formatBucket(it);
    return '<div class="fr"><div class="im"><img alt="Frame from ' + esc(it.name) + '" src="' + it.thumb + '"><span class="id">' + it.tag + '</span></div>' +
      '<div class="nm" title="' + esc(it.name) + '">' + esc(it.name) + '</div><div class="mt">' + esc(meta) + '</div></div>';
  }
  function errCard(it) {
    return '<div class="fr err"><div class="im">' + esc(it.err) + '</div><div class="nm" title="' + esc(it.name) + '">' + esc(it.name) + '</div></div>';
  }

  function renderSheet() {
    var ok = state.ok, html = '', singles = [];
    state.groups.forEach(function (g, gi) {
      if (g.length === 1) { singles.push(g[0]); return; }
      var pairs = [];
      for (var i = 0; i < g.length; i++) for (var j = i + 1; j < g.length; j++) pairs.push([g[i], g[j], state.S[g[i]][g[j]]]);
      pairs.sort(function (a, b) { return b[2] - a[2]; });
      var avg = pairs.reduce(function (s, p) { return s + p[2]; }, 0) / pairs.length;
      html += '<div class="strip dupe"><div class="hd"><span><b>Group ' + g.letter + '</b> · ' + plural(g.length, 'creative') + ' read as one concept</span><span>average likeness ' + avg.toFixed(2) + '</span></div>' +
        '<div class="frames" data-ring="' + gi + '">' + g.map(function (idx) { return frameCard(ok[idx]); }).join('') + '</div>' +
        '<ul class="pairs">' + pairs.slice(0, 4).map(function (p) {
          var a = ok[p[0]], b = ok[p[1]], h = state.HS[p[0]][p[1]], body = (p[2] - HOOK_FRAME_WEIGHT * h) / (1 - HOOK_FRAME_WEIGHT);
          return '<li><b>' + a.tag + ' and ' + b.tag + '</b> likeness ' + p[2].toFixed(2) + ' (opening ' + h.toFixed(2) + ', body ' + body.toFixed(2) + ')</li>';
        }).join('') + '</ul></div>';
    });
    if (singles.length) {
      html += '<div class="strip"><div class="hd"><span><b>' + plural(singles.length, 'creative') + ' with no near-duplicate</b></span><span>each reads as its own concept</span></div>' +
        '<div class="frames">' + singles.map(function (idx) { return frameCard(ok[idx]); }).join('') + '</div></div>';
    }
    var errs = state.items.filter(function (it) { return it.err; });
    if (errs.length) html += '<div class="strip"><div class="hd"><span><b>' + plural(errs.length, 'file') + ' could not be read</b></span></div><div class="frames">' + errs.map(errCard).join('') + '</div></div>';
    $('sheet').innerHTML = html;
    drawRings();
    renderHeat();
  }

  function renderHeat() {
    var n = state.ok.length, box = $('heat');
    if (!box) return;
    if (n < 2 || n > 30) { box.innerHTML = n > 30 ? '<p class="note">The likeness grid is shown for up to 30 creatives.</p>' : ''; return; }
    var h = '<div class="row"><span class="h"></span>' + state.ok.map(function (it) { return '<span class="h">' + it.tag + '</span>'; }).join('') + '</div>';
    for (var i = 0; i < n; i++) {
      h += '<div class="row"><span class="h">' + state.ok[i].tag + '</span>';
      for (var j = 0; j < n; j++) {
        var v = state.S[i][j], a = i === j ? 0.15 : clamp((v - 0.35) / 0.55, 0.05, 1);
        h += '<span class="c" title="' + esc(state.ok[i].name + ' and ' + state.ok[j].name + ': ' + v.toFixed(2)) + '" style="background:rgba(207,51,38,' + a.toFixed(2) + ');color:' + (a > 0.5 ? '#fff' : 'inherit') + '">' + (i === j ? '' : Math.round(v * 100)) + '</span>';
      }
      h += '</div>';
    }
    box.innerHTML = h;
  }

  function renderDims() {
    var r = state.result;
    if (!r || r.score === null) { $('dims').innerHTML = '<p class="empty">The breakdown appears once you have at least three creatives.</p>'; return; }
    $('dims').innerHTML = r.dims.map(function (d) {
      var wt = Math.round(DIM_WEIGHTS[d.key] * 100) + '% of score';
      if (d.value === null) return '<div class="dim"><span class="k">' + d.label + '</span><span class="tr"></span><span class="v">n/a</span><span class="why">' + esc(d.why) + '</span></div>';
      return '<div class="dim"><span class="k">' + d.label + ' <span class="note">(' + wt + ')</span></span><span class="tr"><i style="width:' + Math.round(d.value) + '%"></i></span><span class="v">' + Math.round(d.value) + '</span><span class="why">' + esc(d.why) + '</span></div>';
    }).join('');
  }

  function renderRecs() {
    var r = state.result;
    $('recs').innerHTML = (r && r.recs.length) ? r.recs.map(function (x) { return '<li><b>' + esc(x.lead) + '</b><span>' + esc(x.body) + '</span></li>'; }).join('') : '<li><span>Nothing to change yet.</span></li>';
  }

  function renderTags() {
    var opts = function (cur) { return '<option value="">Not tagged</option>' + ANGLES.map(function (a) { return '<option' + (cur === a ? ' selected' : '') + '>' + esc(a) + '</option>'; }).join(''); };
    var body = state.ok.map(function (it) {
      var t = state.tags[it.id] || {};
      return '<tr data-id="' + it.id + '"><td><img class="th" alt="" src="' + it.thumb + '"></td><td>' + esc(it.name) + '</td><td>' + it.group + '</td>' +
        '<td><select aria-label="Angle for ' + esc(it.name) + '">' + opts(t.angle) + '</select></td>' +
        '<td><input type="text" maxlength="40" placeholder="e.g. agency owner" aria-label="Audience for ' + esc(it.name) + '" value="' + esc(t.persona || '') + '"></td></tr>';
    }).join('');
    $('tagtable').innerHTML = '<thead><tr><th></th><th>File</th><th>Group</th><th>Angle</th><th>Audience</th></tr></thead><tbody>' + body + '</tbody>';
  }

  function renderMatrix() {
    var info = tagInfo(), t = $('matrix');
    if (!info.tagged) { t.innerHTML = '<tbody><tr><td class="empty">Tag at least one creative above to see which angles and audiences you have not covered.</td></tr></tbody>'; return; }
    var head = '<thead><tr><th>Angle</th>' + info.cols.map(function (c) { return '<th class="num">' + esc(c) + '</th>'; }).join('') + '</tr></thead>';
    var body = info.rows.map(function (r) {
      return '<tr><td>' + esc(r.angle) + '</td>' + r.counts.map(function (c) { return c ? '<td class="has">' + c + '</td>' : '<td class="gap">gap</td>'; }).join('') + '</tr>';
    }).join('');
    t.innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  function renderCsv() {
    var c = state.csv, box = $('csvOut');
    if (!c) { box.innerHTML = ''; return; }
    if (c.error) { box.innerHTML = '<p class="empty">' + esc(c.error) + '</p>'; return; }
    var kp = [
      ['' + c.ads.length, 'ads in your file'],
      ['' + c.matched, 'matched to uploaded creatives'],
      [pct(c.topAdShare), 'of spend on the top ad'],
      [pct(c.top3Share), 'on the top three ads'],
      [c.effective.toFixed(1), 'ads sharing the money equally']
    ];
    if (c.topGroupShare !== null) kp.push([pct(c.topGroupShare) + ' (group ' + c.topGroup + ')', 'of matched spend in one concept group']);
    var warn = '';
    if (c.matchedSpend / c.total < 0.5) warn += '<p class="note">Less than half the spend matched your uploaded files. Name your files like your ads (for example the Ad name in Ads Manager) so they can be matched.</p>';
    if (c.topGroupShare !== null && c.topGroupShare > 0.6) warn += '<p class="note"><b>Heavy concentration.</b> Over 60% of matched spend sits in one concept group. That is our rule of thumb, not a Meta rule.</p>';
    var rows = c.sorted.slice(0, 15).map(function (a) {
      var sh = c.total ? a.spend / c.total : 0;
      return '<tr><td>' + esc(a.name) + '</td><td class="num">' + a.spend.toLocaleString(undefined, { maximumFractionDigits: 2 }) + '</td><td class="num">' + pct(sh) + '</td><td><span class="spendbar"><i style="width:' + Math.round(sh * 100) + '%"></i></span></td><td>' + (a.group ? 'Group ' + a.group : 'no match') + '</td></tr>';
    }).join('');
    box.innerHTML = '<div class="kpis">' + kp.map(function (k) { return '<div class="kpi"><b>' + esc(k[0]) + '</b><span>' + esc(k[1]) + '</span></div>'; }).join('') + '</div>' + warn +
      '<div class="tw"><table><thead><tr><th>Ad</th><th class="num">Spend</th><th class="num">Share</th><th></th><th>Concept</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function renderPlan() { $('plan').textContent = buildPlan(); }

  function renderAll() {
    renderSummary(); renderSheet(); renderDims(); renderRecs(); renderTags(); renderMatrix(); matchCsv(); renderCsv(); renderPlan();
    $('sensOut').textContent = state.sens.toFixed(2);
  }

  /* ---------- exports ---------- */
  function summaryText() {
    var r = state.result, out = ['Creative Diversity Lab summary (our estimate, not Meta\'s score)'];
    if (!r || r.score === null) return out.concat(['Not enough creatives to score.']).join('\n');
    out.push('Diversity estimate: ' + r.score + ' (' + r.label + ')');
    r.finds.forEach(function (f) { out.push('- ' + f.lead + ' ' + f.body); });
    out.push('', 'What to change:');
    r.recs.forEach(function (x) { out.push('- ' + x.lead + ' ' + x.body); });
    out.push('', buildPlan());
    return out.join('\n');
  }
  function csvEscape(s) { s = String(s == null ? '' : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function creativesCsv() {
    var rows = [['file', 'group', 'opening_group', 'type', 'seconds', 'width', 'height', 'angle', 'audience', 'spend']];
    state.ok.forEach(function (it) {
      var t = state.tags[it.id] || {}, sp = '';
      if (state.csv && state.csv.ads) state.csv.ads.forEach(function (a) { if (a.item === it) sp = a.spend; });
      rows.push([it.name, it.group, it.hookGroup + 1, it.kind, it.kind === 'video' ? it.dur.toFixed(1) : '', it.w, it.h, t.angle || '', t.persona || '', sp]);
    });
    return rows.map(function (r) { return r.map(csvEscape).join(','); }).join('\n');
  }
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type })), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove(); return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    return Promise.resolve(fallback());
  }

  /* ---------- the run ---------- */
  function analyze(files) {
    if (state.busy) return Promise.resolve();
    files = Array.prototype.slice.call(files).filter(isMedia);
    if (!files.length) { setStatus('No video or image files found. Try MP4, MOV, WebM, JPG, PNG or WebP.'); return Promise.resolve(); }
    if (files.length > MAX_FILES) { setStatus('Using the first ' + MAX_FILES + ' of ' + files.length + ' files.'); files = files.slice(0, MAX_FILES); }
    state.busy = true; state.items = []; state.tags = {}; state.csv = null; $('csvOut').innerHTML = '';
    $('results').hidden = true;
    var t0 = Date.now(), done = 0;
    function step(i) {
      if (i >= files.length) return Promise.resolve();
      var f = files[i], id = 'f' + (i + 1);
      setStatus('Reading ' + (i + 1) + ' of ' + files.length + ': ' + f.name);
      setBar(i / files.length);
      var p = isVideoFile(f) ? readVideo(f, id) : readImage(f, id);
      return p.then(function (it) { state.items.push(it); }, function (e) {
        state.items.push({ id: id, name: f.name, err: e && e.message ? e.message : 'Could not read this file.' });
      }).then(function () { done++; return step(i + 1); });
    }
    return step(0).then(function () {
      state.ok = state.items.filter(function (it) { return !it.err; });
      setBar(1);
      if (!state.ok.length) { setStatus('None of these files could be read in this browser.'); state.busy = false; setBar(null); showErrorsOnly(); return; }
      setStatus('Comparing ' + state.ok.length + ' creatives...');
      return wait(30).then(function () {
        computeMatrices(); regroup(); renderAll();
        $('results').hidden = false; $('clear').hidden = false;
        setStatus('Done in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s. Nothing left this tab.');
        setBar(null); state.busy = false;
        window.scrollTo({ top: $('results').getBoundingClientRect().top + window.pageYOffset - 12, behavior: reducedMotion() ? 'auto' : 'smooth' });
        drawRings();
      });
    }).catch(function (e) { state.busy = false; setBar(null); setStatus('Something went wrong: ' + (e && e.message ? e.message : e)); });
  }
  function showErrorsOnly() {
    state.groups = []; state.hookGroups = []; state.result = { n: 0, dims: [], finds: [], recs: [], score: null };
    $('results').hidden = false; renderSummary(); renderSheet(); $('dims').innerHTML = ''; $('recs').innerHTML = '';
  }

  function reset() {
    state.items = []; state.ok = []; state.tags = {}; state.csv = null; state.result = null;
    $('results').hidden = true; $('clear').hidden = true; $('csvOut').innerHTML = ''; $('file').value = ''; $('csvFile').value = '';
    setStatus(''); setBar(null);
  }

  /* ---------- sample set (drawn here, so the page can be tried with no files) ---------- */
  function canvasFile(draw, name, w, h) {
    return new Promise(function (resolve) {
      var c = document.createElement('canvas'); c.width = w || 540; c.height = h || 540;
      var x = c.getContext('2d'); draw(x, c.width, c.height);
      c.toBlob(function (b) { resolve(new File([b], name, { type: 'image/png' })); }, 'image/png');
    });
  }
  function txt(x, s, px, py, size, color, weight, align) {
    x.fillStyle = color; x.font = (weight || 700) + ' ' + size + 'px system-ui, Arial, sans-serif'; x.textAlign = align || 'left'; x.fillText(s, px, py);
  }
  function problemAd(bg, accent, line1, line2, logo) {
    return function (x, w, h) {
      x.fillStyle = bg; x.fillRect(0, 0, w, h);
      x.fillStyle = accent; x.fillRect(40, 60, 12, 220);
      txt(x, line1, 76, 130, 54, '#ffffff'); txt(x, line2, 76, 200, 54, '#ffffff');
      x.fillStyle = 'rgba(255,255,255,.12)'; x.fillRect(40, 330, w - 80, 150);
      x.fillStyle = accent; x.fillRect(60, 350, 150, 110);
      x.fillStyle = 'rgba(255,255,255,.35)'; x.fillRect(230, 360, 250, 22); x.fillRect(230, 400, 200, 22); x.fillRect(230, 440, 140, 22);
      if (logo) { x.fillStyle = '#fff'; x.beginPath(); x.arc(w - 70, 70, 28, 0, 6.3); x.fill(); }
    };
  }
  function sampleFiles() {
    return Promise.all([
      canvasFile(problemAd('#16202e', '#ff6b3d', 'Still copying leads', 'by hand every week?'), 'sample-01-problem-hand-copy.png'),
      canvasFile(problemAd('#16202e', '#ff6b3d', 'Still copying leads', 'manually each week?'), 'sample-02-problem-manual-copy.png'),
      canvasFile(problemAd('#1d2a1f', '#6fcf7a', 'Still copying leads', 'by hand every week?', true), 'sample-03-problem-green-logo.png'),
      canvasFile(function (x, w, h) {
        x.fillStyle = '#f7f3ea'; x.fillRect(0, 0, w, h);
        [['4.9', '#1b6fd6'], ['312', '#d6481b'], ['98%', '#1b8a4a']].forEach(function (s, i) { x.fillStyle = s[1]; x.fillRect(40 + i * 165, 150, 150, 260); txt(x, s[0], 115 + i * 165, 300, 52, '#fff', 800, 'center'); });
        txt(x, 'Loved by 300+ teams', w / 2, 90, 42, '#222', 800, 'center');
      }, 'sample-04-proof-numbers.png'),
      canvasFile(function (x, w, h) {
        x.fillStyle = '#e8f0ff'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#ffffff'; x.fillRect(40, 40, w - 80, h - 80);
        x.fillStyle = '#2b5fd9'; x.fillRect(40, 40, 120, h - 80);
        for (var i = 0; i < 5; i++) { x.fillStyle = '#dfe6f5'; x.fillRect(190, 80 + i * 80, 300, 50); x.fillStyle = '#2b5fd9'; x.fillRect(190, 80 + i * 80, 60 + i * 40, 50); }
      }, 'sample-05-demo-dashboard.png'),
      canvasFile(function (x, w, h) {
        x.fillStyle = '#ffd400'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#111'; x.beginPath(); x.moveTo(0, h); x.lineTo(w, h * 0.45); x.lineTo(w, h); x.closePath(); x.fill();
        txt(x, '30% OFF', w / 2, 230, 120, '#111', 900, 'center'); txt(x, 'this week only', w / 2, 300, 40, '#111', 700, 'center');
      }, 'sample-06-offer.png'),
      canvasFile(function (x, w, h) {
        x.fillStyle = '#f4d9c6'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#b4634a'; x.beginPath(); x.arc(160, 190, 90, 0, 6.3); x.fill();
        x.fillStyle = '#fff'; x.fillRect(280, 110, 220, 18); x.fillRect(280, 150, 200, 18); x.fillRect(280, 190, 230, 18); x.fillRect(280, 230, 160, 18);
        txt(x, '“We cut our reporting time in half.”', 40, 400, 30, '#4a2b1d', 700);
      }, 'sample-07-testimonial.png'),
      canvasFile(function (x, w, h) {
        x.fillStyle = '#7a1230'; x.fillRect(0, 0, w / 2, h); x.fillStyle = '#0f4d3a'; x.fillRect(w / 2, 0, w / 2, h);
        txt(x, 'Before', w / 4, 120, 44, '#fff', 800, 'center'); txt(x, 'After', w * 3 / 4, 120, 44, '#fff', 800, 'center');
        for (var i = 0; i < 4; i++) { x.fillStyle = 'rgba(255,255,255,.25)'; x.fillRect(40, 170 + i * 80, 190, 50); x.fillStyle = 'rgba(255,255,255,.6)'; x.fillRect(310, 170 + i * 80, 190 - i * 30, 50); }
      }, 'sample-08-comparison.png')
    ]);
  }

  /* ---------- wiring ---------- */
  function wire() {
    var drop = $('drop'), file = $('file');
    $('pick').addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () { if (file.files && file.files.length) analyze(file.files); });
    $('sample').addEventListener('click', function () { sampleFiles().then(analyze); });
    $('clear').addEventListener('click', reset);
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files.length) analyze(e.dataTransfer.files); });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    var raf = 0;
    $('sens').addEventListener('input', function () {
      state.sens = parseInt(this.value, 10) / 100; $('sensOut').textContent = state.sens.toFixed(2);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () { if (state.ok.length) { regroup(); renderAll(); } });
    });
    $('target').addEventListener('change', function () {
      state.target = clamp(parseInt(this.value, 10) || 8, 3, 20); this.value = state.target;
      if (state.ok.length) { state.result = scoreBatch(); renderAll(); }
    });
    $('tagtable').addEventListener('change', function (e) { tagEvent(e); });
    $('tagtable').addEventListener('input', function (e) { tagEvent(e); });
    function tagEvent(e) {
      var tr = e.target.closest('tr'); if (!tr || !tr.getAttribute('data-id')) return;
      var id = tr.getAttribute('data-id'), t = state.tags[id] || (state.tags[id] = {});
      if (e.target.tagName === 'SELECT') t.angle = e.target.value; else t.persona = e.target.value;
      renderMatrix(); renderPlan();
    }
    $('csvFile').addEventListener('change', function () {
      var f = this.files && this.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () { state.csv = analyseCsv(String(rd.result)); matchCsv(); renderCsv(); renderPlan(); };
      rd.onerror = function () { state.csv = { error: 'Could not read that file.' }; renderCsv(); };
      rd.readAsText(f);
    });
    function flash(btn, msg) { var o = btn.textContent; btn.textContent = msg; setTimeout(function () { btn.textContent = o; }, 1600); }
    $('copySummary').addEventListener('click', function () { var b = this; copyText(summaryText()).then(function (ok) { flash(b, ok ? 'Copied' : 'Copy failed'); }); });
    $('copyPlan').addEventListener('click', function () { var b = this; copyText(buildPlan()).then(function (ok) { flash(b, ok ? 'Copied' : 'Copy failed'); }); });
    $('dlCsv').addEventListener('click', function () { download('creative-diversity-lab.csv', creativesCsv(), 'text/csv'); });
    $('printBtn').addEventListener('click', function () { window.print(); });
    var rz = 0;
    window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(drawRings, 150); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawRings);
  }

  window.CDL = { describeCanvas: function (c) { return describe(rgb32(c, c.width, c.height)); }, frameSim: frameSim, sampleFiles: sampleFiles, analyze: analyze, state: state, parseCSV: parseCSV, analyseCsv: analyseCsv, WEIGHTS: WEIGHTS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
