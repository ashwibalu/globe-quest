/* Globe Quest: learn where every country on Earth is.
 * Plain browser JS: d3 (orthographic projection + canvas), topojson-client, no build step. */
(() => {
  'use strict';

  // ---------- Data ----------
  const STORE_KEY = 'globequest.v1';
  const EARTH_KM = 6371;
  const MARKER_PX = 4;          // countries smaller than this on screen get a clickable dot
  const NAME_FIX = { Kosovo: 'XK', Somaliland: '706', 'N. Cyprus': '196' }; // map shapes without ISO ids
  const REGIONS = ['Africa', 'Americas', 'Asia', 'Europe', 'Oceania'];
  // Lit-globe palette: ivory and parchment land, misty sea, amber lamp light.
  const PALETTE = ['#f4ead3', '#efe0c0', '#f7f0de', '#eadbb8', '#f1e4c9', '#e8d7b2', '#f5ecd6', '#ecdfc3'];
  const COL = {
    target: '#e3a640', right: '#8db07f', missed: '#d98a63', wrong: '#cf5f4e', selected: '#e9b85c',
    dimmed: '#d5d3cc', hover: '#e8b04a',
    mastery: { unseen: '#e2ddd2', weak: '#d98272', learning: '#e7bd62', mastered: '#93b585' },
  };

  const byId = new Map(window.COUNTRIES.map(c => [c.id, { ...c, features: [] }]));
  const countries = [...byId.values()];
  const sovereign = countries.filter(c => c.sovereign);

  const world = window.WORLD;
  const features = topojson.feature(world, world.objects.countries).features;
  const borders = topojson.mesh(world, world.objects.countries);
  const graticule = d3.geoGraticule10();

  features.forEach((f, i) => {
    const cid = f.id || NAME_FIX[f.properties.name] || null;
    f.c = cid ? byId.get(cid) || null : null;
    if (f.c) f.c.features.push(f);
    f.bounds = d3.geoBounds(f);
    f.color = PALETTE[hash(cid || f.properties.name) % PALETTE.length];
  });
  countries.forEach(c => {
    c.centroid = c.latlng && c.latlng.length === 2 ? [c.latlng[1], c.latlng[0]]
      : c.features.length ? d3.geoCentroid(c.features[0]) : null;
    c.rAng = Math.sqrt(Math.max(c.area || 1, 0.5) / Math.PI) / EARTH_KM; // angular radius, radians
    c.color = PALETTE[hash(c.id) % PALETTE.length];
    c.names = [c.name, c.official, ...(c.alt || [])].map(norm).filter(Boolean);
  });

  // ---------- Persistent progress ----------
  let progress = load();
  function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(progress)); } catch { /* private mode */ } }
  function rec(c) { return progress[c.iso3]; }
  function level(c) { // 'unseen' | 'weak' | 'learning' | 'mastered'
    const p = rec(c);
    if (!p) return 'unseen';
    return p.box >= 3 ? 'mastered' : p.box >= 1 ? 'learning' : 'weak';
  }
  function record(c, firstTry) {
    const p = progress[c.iso3] || (progress[c.iso3] = { box: 0, seen: 0, right: 0 });
    p.seen++;
    if (firstTry) { p.right++; p.box = Math.min(5, p.box + 1); } else { p.box = 0; }
    p.last = Date.now();
    save();
    renderProgress();
  }

  // ---------- App state ----------
  const S = {
    mode: 'explore',
    region: 'World',
    hover: null,
    selected: null,
    labels: false,
    mastery: false,
    spin: true,
    lastInteract: 0,
    flash: null,          // { c, until, color }
    quiz: null,
    opts: { len: '10', order: 'smart', answer: 'choice', hints: 'on' },
  };

  // ---------- Globe ----------
  const canvas = $('#globe');
  const ctx = canvas.getContext('2d');
  const projection = d3.geoOrthographic().clipAngle(90).precision(0.35);
  const path = d3.geoPath(projection, ctx);
  let W = 0, H = 0;
  let rotation = [-10, -25, 0];
  let zoom = 1;
  let anim = null;
  let dirty = true;
  let markerHits = [];

  function baseRadius() { return Math.min(W, H) * 0.42; }
  function centerX() {
    if (W <= 900) return W / 2;
    const left = S.quiz && !S.quiz.done ? 420 : 0; // quiz prompt sits on the left on wide screens
    return left + (W - left - 300) / 2 + 10;
  }
  function updateProjection() {
    projection.translate([centerX(), H / 2 + 20]).scale(baseRadius() * zoom).rotate(rotation);
  }
  function viewCenter() { return [-rotation[0], -rotation[1]]; }
  function isVisible(lonlat, margin = 0.02) { return d3.geoDistance(lonlat, viewCenter()) < Math.PI / 2 - margin; }
  function requestDraw() { dirty = true; }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    W = Math.round(r.width) || innerWidth; H = Math.round(r.height) || innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    requestDraw();
  }

  function inRegion(c, region = S.region) {
    if (!c) return false;
    if (region === 'World') return true;
    const [k, v] = region.split(':');
    return k === 'R' ? c.region === v : c.subregion === v;
  }

  function fillFor(c, f, now) {
    const q = S.quiz;
    if (S.flash && S.flash.c === c && now < S.flash.until) return S.flash.color;
    if (q && c) {
      const st = q.status.get(c.id);
      if (st === 'target') return COL.target;
      if (st === 'right') return COL.right;
      if (st === 'missed') return COL.missed;
    }
    if (S.mode === 'explore' && c && c === S.selected) return COL.selected;
    let base;
    if (S.mode === 'explore' && S.mastery && c && c.sovereign) {
      base = COL.mastery[level(c)];
    } else {
      base = c ? c.color : (f ? f.color : PALETTE[0]);
    }
    if (S.region !== 'World' && !inRegion(c)) base = COL.dimmed;
    if (c && c === S.hover) base = d3.interpolateRgb(base, COL.hover)(0.45);
    return base;
  }

  function draw(now) {
    updateProjection();
    ctx.clearRect(0, 0, W, H);
    const [cx, cy] = projection.translate();
    const r = projection.scale();

    // soft shadow on the "table" and a warm lamp glow around the globe
    ctx.save();
    ctx.shadowColor = 'rgba(90,70,40,0.28)'; ctx.shadowBlur = r * 0.18; ctx.shadowOffsetY = r * 0.06;
    ctx.fillStyle = '#d9dde0';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fill();
    ctx.restore();
    const glow = ctx.createRadialGradient(cx, cy, r * 0.95, cx, cy, r * 1.22);
    glow.addColorStop(0, 'rgba(255,228,170,0.45)');
    glow.addColorStop(1, 'rgba(255,228,170,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.22, 0, 2 * Math.PI); ctx.fill();

    // ocean: frosted grey-blue, lit from inside
    const ocean = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.05, cx, cy, r);
    ocean.addColorStop(0, '#eef1f1');
    ocean.addColorStop(0.55, '#d3dade');
    ocean.addColorStop(1, '#aeb9c1');
    ctx.fillStyle = ocean;
    ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();

    ctx.beginPath(); path(graticule);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 0.6; ctx.stroke();

    // land
    for (const f of features) {
      ctx.beginPath(); path(f);
      ctx.fillStyle = fillFor(f.c, f, now);
      ctx.fill();
    }
    ctx.beginPath(); path(borders);
    ctx.strokeStyle = 'rgba(150,128,92,0.75)'; ctx.lineWidth = zoom > 4 ? 0.9 : 0.5; ctx.stroke();

    // inner light: warm centre, slightly darker rim, like a lamp inside the globe
    const light = ctx.createRadialGradient(cx - r * 0.15, cy - r * 0.2, 0, cx, cy, r);
    light.addColorStop(0, 'rgba(255,246,220,0.35)');
    light.addColorStop(0.6, 'rgba(255,246,220,0)');
    light.addColorStop(1, 'rgba(110,115,120,0.22)');
    ctx.fillStyle = light;
    ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();

    // chrome meridian ring
    const ring = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    ring.addColorStop(0, '#ffffff'); ring.addColorStop(0.35, '#9aa0a6');
    ring.addColorStop(0.6, '#f4f5f6'); ring.addColorStop(1, '#7d838a');
    ctx.beginPath(); ctx.arc(cx, cy, r + 1.5, 0, 2 * Math.PI);
    ctx.strokeStyle = ring; ctx.lineWidth = 2.5; ctx.stroke();

    // outline emphasised countries
    for (const c of emphasised()) {
      if (!c.features.length) continue;
      ctx.beginPath(); c.features.forEach(f => path(f));
      ctx.strokeStyle = '#5a4a32'; ctx.lineWidth = 1.6; ctx.stroke();
    }

    drawMarkers(now);
    drawPulse(now);
    drawLabels(now);
  }

  function emphasised() {
    const out = new Set();
    if (S.mode === 'explore' && S.selected) out.add(S.selected);
    if (S.flash && performance.now() < S.flash.until) out.add(S.flash.c);
    const q = S.quiz;
    if (q && q.current && (q.answered || q.type === 'name')) out.add(q.current);
    return [...out].filter(Boolean);
  }

  function drawMarkers(now) {
    markerHits = [];
    const s = projection.scale();
    for (const c of sovereign) {
      if (!c.centroid || s * c.rAng >= MARKER_PX || !isVisible(c.centroid)) continue;
      const [x, y] = projection(c.centroid);
      const big = c === S.hover || emphasised().includes(c);
      ctx.beginPath(); ctx.arc(x, y, big ? 5.5 : 3.6, 0, 2 * Math.PI);
      ctx.fillStyle = fillFor(c, null, now);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = inRegion(c) ? 'rgba(120,100,70,0.9)' : 'rgba(120,100,70,0.3)';
      ctx.stroke();
      markerHits.push({ c, x, y });
    }
  }

  function pulseTarget() {
    const q = S.quiz;
    if (q && q.current && (q.type === 'name' || q.answered)) return q.current;
    if (S.mode === 'explore' && S.selected) return S.selected;
    return null;
  }

  function drawPulse(now) {
    const c = pulseTarget();
    if (!c || !c.centroid || !isVisible(c.centroid)) return;
    const rpx = projection.scale() * c.rAng;
    if (rpx > 14) return;
    const [x, y] = projection(c.centroid);
    const t = (now % 1400) / 1400;
    ctx.beginPath(); ctx.arc(x, y, 8 + t * 18, 0, 2 * Math.PI);
    ctx.strokeStyle = `rgba(214,148,40,${1 - t})`; ctx.lineWidth = 2.5; ctx.stroke();
  }

  function drawLabels(now) {
    const s = projection.scale();
    const drawn = new Set();
    const label = (c, strong) => {
      if (!c || drawn.has(c) || !c.centroid || !isVisible(c.centroid, 0.15)) return;
      drawn.add(c);
      const [x, y] = projection(c.centroid);
      const small = s * c.rAng < 10;
      ctx.font = strong ? '700 14px "Segoe UI", system-ui, sans-serif' : '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const ty = small ? y - (strong ? 18 : 11) : y;
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,251,240,0.9)'; ctx.lineJoin = 'round';
      ctx.strokeText(c.name, x, ty);
      ctx.fillStyle = strong ? '#2b2620' : 'rgba(60,52,40,0.85)';
      ctx.fillText(c.name, x, ty);
    };

    const q = S.quiz;
    if (S.flash && now < S.flash.until) label(S.flash.c, true);
    if (q && q.current && q.answered) label(q.current, true);
    if (S.mode === 'explore') {
      label(S.selected, true);
      if (S.labels) {
        for (const c of sovereign) {
          if (!c.features.length) continue;
          if (2 * s * c.rAng > c.name.length * 6.2) label(c, false);
        }
      }
    }
  }

  // ---------- Hit testing ----------
  function onSphere(x, y) {
    const [cx, cy] = projection.translate();
    return Math.hypot(x - cx, y - cy) <= projection.scale();
  }
  function inBounds(b, p) {
    const [[x0, y0], [x1, y1]] = b;
    if (p[1] < y0 - 0.01 || p[1] > y1 + 0.01) return false;
    return x0 <= x1 ? p[0] >= x0 - 0.01 && p[0] <= x1 + 0.01 : p[0] >= x0 || p[0] <= x1;
  }
  // Pointer position in the canvas's own coordinates, so clicks line up with what is drawn
  // even if the canvas is offset or scaled (mobile address bars, embedded previews, zoom).
  function local(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (W / (r.width || W)), (e.clientY - r.top) * (H / (r.height || H))];
  }
  function countryAt(p) {
    for (const f of features) {
      if (inBounds(f.bounds, p) && d3.geoContains(f, p)) return f;
    }
    return null;
  }
  function hitTest(x, y) {
    updateProjection(); // make sure we test against the view that is on screen
    // Dots for tiny countries win when you click right on them; a near miss only counts
    // if there is no other country under the pointer.
    let best = null, bd = 10;
    for (const m of markerHits) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < bd) { bd = d; best = m.c; }
    }
    if (!onSphere(x, y)) return best ? { c: best, lonlat: best.centroid } : null;
    const p = projection.invert([x, y]);
    if (best && bd <= 5.5) return { c: best, lonlat: p };
    const f = countryAt(p);
    if (f) return { c: f.c, name: f.properties.name, lonlat: p };
    if (best) return { c: best, lonlat: p };
    // Near miss: a click just off a coastline or small island counts as that country.
    const near = nearestLand(x, y);
    if (near) return { c: near.c, name: near.properties.name, lonlat: p };
    return { c: null, ocean: true, lonlat: p };
  }
  function nearestLand(x, y) {
    for (const rad of [3, 6, 9]) {
      for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6 + (rad === 6 ? Math.PI / 12 : 0);
        const sx = x + rad * Math.cos(a), sy = y + rad * Math.sin(a);
        if (!onSphere(sx, sy)) continue;
        const f = countryAt(projection.invert([sx, sy]));
        if (f) return f;
      }
    }
    return null;
  }

  // ---------- Camera ----------
  function zoomFor(c, frac = 0.22, max = 10) {
    return clamp(frac / c.rAng, 1, max);
  }
  function flyTo(lonlat, toZoom = zoom, dur = 1100) {
    if (!lonlat) return;
    const from = rotation.slice();
    const to = [-lonlat[0], clamp(-lonlat[1], -85, 85), 0];
    const dl = ((to[0] - from[0]) % 360 + 540) % 360 - 180;
    to[0] = from[0] + dl;
    const dist = d3.geoDistance(viewCenter(), lonlat);
    anim = { t0: performance.now(), dur, from, to, z0: zoom, z1: toZoom, bump: Math.min(0.45, dist / Math.PI * 0.8) };
  }
  function flyToCountry(c, frac, max) { if (c && c.centroid) flyTo(c.centroid, zoomFor(c, frac, max)); }
  function flyToRegion(region = S.region) {
    if (region === 'World') { flyTo(viewCenter(), 1); return; }
    // Russia's reference point is deep in Siberia, so it would drag "Europe" off to the east.
    let list = sovereign.filter(c => inRegion(c, region) && c.centroid);
    if (list.length > 1) list = list.filter(c => c.iso3 !== 'RUS');
    if (!list.length) return;
    let X = 0, Y = 0, Z = 0;
    for (const c of list) {
      const [l, p] = c.centroid.map(d => d * Math.PI / 180);
      X += Math.cos(p) * Math.cos(l); Y += Math.cos(p) * Math.sin(l); Z += Math.sin(p);
    }
    const center = [Math.atan2(Y, X) * 180 / Math.PI, Math.atan2(Z, Math.hypot(X, Y)) * 180 / Math.PI];
    const dists = list.map(c => d3.geoDistance(center, c.centroid) + Math.min(c.rAng, 0.1)).sort((x, y) => x - y);
    const spread = dists[Math.floor((dists.length - 1) * 0.9)];
    flyTo(center, clamp(0.8 / Math.max(spread, 0.05), 1, 6));
  }

  // ---------- Frame loop ----------
  let lastT = performance.now();
  function frame(now) {
    const dt = Math.min(64, now - lastT); lastT = now;
    let active = false;
    if (anim) {
      const t = Math.min(1, (now - anim.t0) / anim.dur);
      const e = d3.easeCubicInOut(t);
      rotation = [lerp(anim.from[0], anim.to[0], e), lerp(anim.from[1], anim.to[1], e), 0];
      zoom = Math.exp(lerp(Math.log(anim.z0), Math.log(anim.z1), e)) * (1 - anim.bump * Math.sin(Math.PI * e));
      if (t >= 1) anim = null;
      active = true;
    } else if (S.mode === 'explore' && S.spin && !S.selected && now - S.lastInteract > 5000 && !dragging) {
      rotation[0] += dt * 0.004;
      active = true;
    }
    if (pulseTarget() || (S.flash && now < S.flash.until + 50)) active = true;
    if (dirty || active) { draw(now); dirty = false; }
    requestAnimationFrame(frame);
  }

  // ---------- Pointer input ----------
  const pointers = new Map();
  let dragging = false, dragStart = null, moved = false, pinch = null;
  const tooltip = $('#tooltip');

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    S.lastInteract = performance.now();
    anim = null;
    if (pointers.size === 1) {
      dragStart = { x: e.clientX, y: e.clientY, rot: rotation.slice() };
      moved = false; dragging = true;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
      moved = true;
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d);
      return;
    }
    if (dragStart && pointers.size === 1) {
      const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
      if (!moved && Math.hypot(dx, dy) > 4) { moved = true; canvas.classList.add('dragging'); }
      if (moved) {
        const k = 180 / Math.PI / projection.scale();
        rotation = [dragStart.rot[0] + dx * k, clamp(dragStart.rot[1] - dy * k, -89, 89), 0];
        S.lastInteract = performance.now();
        requestDraw();
        tooltip.hidden = true;
        return;
      }
    }
    hover(...local(e), e.clientX, e.clientY);
  });
  const endPointer = e => {
    const wasClick = pointers.size === 1 && dragStart && !moved;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) { dragStart = null; dragging = false; canvas.classList.remove('dragging'); }
    if (wasClick && e.type === 'pointerup') click(...local(e));
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { if (!dragging) { S.hover = null; tooltip.hidden = true; requestDraw(); } });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    anim = null;
    S.lastInteract = performance.now();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  function setZoom(z) { zoom = clamp(z, 0.7, 80); requestDraw(); }

  function namesAllowed() {
    const q = S.quiz;
    return S.mode === 'explore' || (q && q.answered) || (q && q.done);
  }

  function hover(x, y, px = x, py = y) {
    const hit = hitTest(x, y);
    const c = hit && hit.c;
    if (c !== S.hover) { S.hover = c; requestDraw(); }
    if (hit && (c || hit.name) && !hit.ocean && namesAllowed()) {
      tooltip.innerHTML = c ? `${flagImg(c, 'sm')} ${esc(c.name)}` : esc(hit.name);
      tooltip.style.left = px + 'px'; tooltip.style.top = py + 'px';
      tooltip.hidden = false;
    } else {
      tooltip.hidden = true;
    }
    canvas.style.cursor = c ? 'pointer' : '';
  }

  function click(x, y) {
    const hit = hitTest(x, y);
    if (S.mode === 'explore') {
      if (hit && hit.c) selectCountry(hit.c, false);
      else { S.selected = null; $('#info').hidden = true; requestDraw(); }
      return;
    }
    const q = S.quiz;
    if (!q || q.done) return;
    if (q.answered || q.type === 'name') { // review: clicking shows facts
      if (hit && hit.c && namesAllowed()) showInfo(hit.c);
      return;
    }
    onFindClick(hit);
  }

  function selectCountry(c, fly = true) {
    S.selected = c;
    showInfo(c);
    if (fly) flyToCountry(c, 0.25, 8);
    requestDraw();
  }

  // ---------- Quiz ----------
  function pool() { return sovereign.filter(c => inRegion(c)); }

  function pickItems(list) {
    let items = list.slice();
    if (S.opts.order === 'smart') {
      items = items
        .map(c => {
          // Missed countries come back first, then new ones (bigger, easier ones before tiny islands), then known ones.
          const p = rec(c);
          const k = p ? p.box * 1.2 : 0.6 + 2.2 * (areaRank(c) / sovereign.length);
          return { c, k: k + Math.random() * 1.4 };
        })
        .sort((a, b) => a.k - b.k)
        .map(x => x.c);
    } else {
      items = shuffle(items);
    }
    const n = S.opts.len === 'all' ? items.length : Math.min(items.length, +S.opts.len);
    return items.slice(0, n);
  }

  function startQuiz(list) {
    const items = list ? shuffle(list.slice()) : pickItems(pool());
    if (!items.length) return;
    S.quiz = {
      type: S.mode, items, i: -1, score: 0, streak: 0, best: 0,
      results: [], status: new Map(), current: null, answered: false, done: false, tries: 0,
    };
    S.selected = null;
    $('#setup').hidden = true;
    $('#summary').hidden = true;
    $('#prompt').hidden = false;
    $('#region').disabled = true;
    flyToRegion();
    nextQuestion();
  }

  function nextQuestion() {
    const q = S.quiz;
    clearTimeout(q.autoNext);
    if (q.current && q.status.get(q.current.id) === 'target') q.status.delete(q.current.id);
    q.i++;
    if (q.i >= q.items.length) { endQuiz(); return; }
    q.current = q.items[q.i];
    q.answered = false; q.tries = 0;
    S.flash = null;
    tooltip.hidden = true;
    const c = q.current;

    $('#q-count').textContent = `${q.i + 1} / ${q.items.length}`;
    $('#q-score').textContent = `${q.score} pts`;
    $('#q-streak').textContent = `🔥 ${q.streak}`;
    $('#q-feedback').innerHTML = '';
    $('#next').hidden = true;

    if (q.type === 'find') {
      if (q.i > 0) flyToRegion(); // reset the camera so the last answer doesn't give anything away
      $('#q-body').innerHTML = `${flagImg(c)}<div><div class="verb">Find on the globe</div><div class="target">${esc(c.name)}</div></div>`;
      $('#q-choices').innerHTML = '';
      $('#q-typeform').hidden = true;
    } else {
      q.status.set(c.id, 'target');
      $('#q-body').innerHTML = `<div><div class="verb">Name the highlighted country</div><div class="sub">Spin the globe for context if you need it</div></div>`;
      flyToCountry(c, 0.13, 7);
      if (S.opts.answer === 'type') {
        $('#q-choices').innerHTML = '';
        $('#q-typeform').hidden = false;
        const inp = $('#q-type'); inp.value = ''; inp.disabled = false;
        setTimeout(() => inp.focus(), 50);
      } else {
        $('#q-typeform').hidden = true;
        const opts = shuffle([c, ...distractors(c, 3)]);
        $('#q-choices').innerHTML = opts.map((o, i) =>
          `<button data-id="${o.id}"><span class="key">${i + 1}</span>${esc(o.name)}</button>`).join('');
      }
    }
    requestDraw();
  }

  function distractors(c, n) {
    const used = new Set([c.id]);
    const out = [];
    const add = list => {
      for (const x of shuffle(list)) {
        if (out.length >= n) return;
        if (x && x.sovereign && !used.has(x.id)) { used.add(x.id); out.push(x); }
      }
    };
    add(c.borders.map(id => byId.get(id)));
    add(sovereign.filter(x => x.subregion === c.subregion));
    add(sovereign.filter(x => x.region === c.region));
    add(sovereign);
    return out;
  }

  function hintText(fromLonLat, c) {
    if (S.opts.hints !== 'on' || !fromLonLat || !c.centroid) return '';
    const km = Math.round(d3.geoDistance(fromLonLat, c.centroid) * EARTH_KM / 50) * 50;
    const dir = compass(bearing(fromLonLat, c.centroid));
    let s = ` ${esc(c.name)} is about <b>${km.toLocaleString()} km ${dir}</b> of there.`;
    if (S.quiz.tries >= 2) s += ` Hint: it's in <b>${esc(c.subregion)}</b>.`;
    return s;
  }

  function onFindClick(hit) {
    const q = S.quiz, c = q.current;
    if (hit && hit.c === c) { answerCorrect(); return; }
    q.tries++;
    let what;
    if (!hit) what = "That's outer space.";
    else if (hit.ocean) what = "That's open ocean.";
    else if (hit.c) {
      what = `That's <span class="bad">${esc(hit.c.name)}</span>${hit.c.sovereign ? '' : ' (a territory)'}.`;
      flash(hit.c);
    } else what = `That's ${esc(hit.name)} (disputed).`;
    if (q.tries >= 3) { reveal(what); return; }
    $('#q-feedback').innerHTML = `${what}${hintText(hit && hit.lonlat, c)} <span class="muted">(${3 - q.tries} ${3 - q.tries === 1 ? 'try' : 'tries'} left)</span>`;
  }

  function onChoice(id) {
    const q = S.quiz;
    if (!q || q.answered || q.type !== 'name') return;
    const picked = byId.get(id);
    const btns = [...$('#q-choices').querySelectorAll('button')];
    btns.forEach(b => {
      b.disabled = true;
      if (b.dataset.id === q.current.id) b.classList.add('right');
      else if (b.dataset.id === id) b.classList.add('wrong');
    });
    if (picked === q.current) answerCorrect();
    else {
      flash(picked, 2600);
      reveal(`Not ${esc(picked.name)}: that's the <span class="bad">red</span> one.`);
    }
  }

  function onType(text) {
    const q = S.quiz, c = q.current;
    if (!q || q.answered) return;
    const n = norm(text);
    if (!n) return;
    const tol = n.length > 6 ? 2 : n.length > 3 ? 1 : 0;
    if (c.names.some(x => x === n) || lev(n, norm(c.name)) <= tol) { answerCorrect(); return; }
    q.tries++;
    const guess = matchCountry(n);
    let msg = guess ? `Not ${esc(guess.name)}.` : `Hmm, I don't know "${esc(text)}".`;
    if (guess && guess.centroid) { flash(guess, 2600); msg += ` ${esc(guess.name)} is the red one.`; }
    if (q.tries >= 2) { $('#q-type').disabled = true; reveal(msg); return; }
    $('#q-feedback').innerHTML = `${msg} <span class="muted">One more try.</span>`;
    $('#q-type').select();
  }

  function answerCorrect() {
    const q = S.quiz, c = q.current;
    const pts = [100, 60, 30][q.tries] || 10;
    const first = q.tries === 0;
    q.answered = true;
    q.score += pts;
    q.streak = first ? q.streak + 1 : 0;
    q.best = Math.max(q.best, q.streak);
    q.status.set(c.id, 'right');
    q.results.push({ c, ok: true, first });
    record(c, first);
    $('#q-score').textContent = `${q.score} pts`;
    $('#q-streak').textContent = `🔥 ${q.streak}`;
    const praise = first ? pick(['Nailed it!', 'Correct!', 'Spot on!', 'Yes!', 'Perfect!']) : 'Got it.';
    $('#q-feedback').innerHTML = `<span class="good">${praise}</span> ${flagImg(c, 'sm')} <b>${esc(c.name)}</b>, capital ${esc(c.capital || 'n/a')}. <span class="muted">+${pts}</span>`;
    if (q.type === 'find' && c.rAng * projection.scale() < 6) flyToCountry(c, 0.12, 8);
    showInfo(c);
    finishQuestion(true);
  }

  function reveal(prefix) {
    const q = S.quiz, c = q.current;
    q.answered = true;
    q.streak = 0;
    q.status.set(c.id, 'missed');
    q.results.push({ c, ok: false, first: false });
    record(c, false);
    $('#q-streak').textContent = `🔥 0`;
    $('#q-feedback').innerHTML = `${prefix} <span class="warn">Here's ${esc(c.name)}</span> (${esc(c.subregion)}). Take a good look.`;
    flyToCountry(c, 0.16, 8);
    showInfo(c);
    finishQuestion(false);
  }

  function finishQuestion(ok) {
    const q = S.quiz;
    $('#next').hidden = false;
    $('#next').textContent = q.i + 1 >= q.items.length ? 'See results ⏎' : 'Next ⏎';
    if (ok) q.autoNext = setTimeout(() => { if (S.quiz === q && q.answered) nextQuestion(); }, 1600);
    requestDraw();
  }

  function endQuiz() {
    const q = S.quiz;
    if (!q) return;
    clearTimeout(q.autoNext);
    q.done = true;
    q.current = null;
    $('#prompt').hidden = true;
    $('#region').disabled = false;
    const n = q.results.length;
    const firsts = q.results.filter(r => r.first).length;
    const missed = q.results.filter(r => !r.first).map(r => r.c);
    $('#sum-stats').innerHTML = [
      [q.score, 'points'], [n ? Math.round(firsts / n * 100) + '%' : '-', 'first try'], [q.best, 'best streak'],
    ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
    $('#sum-missed').innerHTML = missed.length
      ? `<p class="muted small">Not first try (click to look again):</p><div class="missed-list">${missed.map(c => `<button data-id="${c.id}">${esc(c.name)}</button>`).join('')}</div>`
      : n ? `<p class="good">Flawless round. 🎉</p>` : '';
    $('#sum-missed-btn').hidden = !missed.length;
    q.missed = missed;
    $('#summary').hidden = false;
    requestDraw();
  }

  function quitToSetup() {
    if (S.quiz) clearTimeout(S.quiz.autoNext);
    S.quiz = null;
    S.flash = null;
    $('#prompt').hidden = true;
    $('#summary').hidden = true;
    $('#region').disabled = false;
    showModeUI();
  }

  function flash(c, ms = 2200) {
    if (!c) return;
    S.flash = { c, until: performance.now() + ms, color: COL.wrong };
    requestDraw();
  }

  // ---------- Info card ----------
  function showInfo(c) {
    const el = $('#info');
    const nb = c.borders.map(id => byId.get(id)).filter(Boolean);
    const p = rec(c);
    const dots = p ? '●'.repeat(Math.min(p.box, 5)) + '○'.repeat(5 - Math.min(p.box, 5)) : '';
    const kind = !c.sovereign ? 'Territory / dependency'
      : c.landlocked ? 'Landlocked' : !nb.length ? 'Island nation' : 'Coastal';
    el.innerHTML = `
      <button class="close" title="Close">✕</button>
      <div class="info-head">${flagImg(c)}<div><h3>${esc(c.name)}</h3><div class="official">${esc(c.official)}</div></div></div>
      <dl>
        <dt>Capital</dt><dd>${esc(c.capital || 'n/a')}</dd>
        <dt>Region</dt><dd>${esc(c.subregion)}</dd>
        <dt>Area</dt><dd>${Math.round(c.area).toLocaleString()} km² <span class="muted">(#${areaRank(c)} of ${sovereign.length})</span></dd>
        <dt>Type</dt><dd>${kind}</dd>
        <dt>Languages</dt><dd>${esc(c.languages.join(', ') || 'n/a')}</dd>
        <dt>Currency</dt><dd>${esc(c.currency || 'n/a')}</dd>
        ${nb.length ? `<dt>Borders</dt><dd class="neighbors">${nb.map(n => `<button data-id="${n.id}">${esc(n.name)}</button>`).join('')}</dd>` : ''}
        ${p ? `<dt>You</dt><dd><span class="mastery-dots">${dots}</span> <span class="muted">${p.right}/${p.seen} first try</span></dd>` : ''}
      </dl>`;
    el.hidden = false;
  }
  const areaOrder = sovereign.slice().sort((a, b) => b.area - a.area);
  function areaRank(c) { const i = areaOrder.indexOf(c); return i < 0 ? '-' : i + 1; }

  // ---------- Progress panel ----------
  function renderProgress() {
    const count = list => {
      const r = { mastered: 0, learning: 0, weak: 0, unseen: 0 };
      list.forEach(c => r[level(c)]++);
      return r;
    };
    const bar = (r, n) => `<div class="bar"><i class="m" style="width:${r.mastered / n * 100}%"></i><i class="l" style="width:${r.learning / n * 100}%"></i></div>`;
    const all = count(sovereign);
    $('#progress-total').innerHTML = `
      <div class="total"><b>${all.mastered}</b> / ${sovereign.length} countries mastered</div>
      ${bar(all, sovereign.length)}
      <div class="legend"><span><i class="m"></i>mastered</span><span><i class="l"></i>learning</span><span><i class="w"></i>missed last time</span></div>`;
    $('#progress-regions').innerHTML = REGIONS.map(R => {
      const list = sovereign.filter(c => c.region === R);
      const r = count(list);
      return `<div class="region-row"><div class="rr-head"><span>${R}</span><span>${r.mastered}/${list.length}</span></div>${bar(r, list.length)}</div>`;
    }).join('');
  }

  // ---------- UI wiring ----------
  function buildRegionSelect() {
    const sel = $('#region');
    let html = `<option value="World">Whole world (${sovereign.length})</option>`;
    for (const R of REGIONS) {
      const list = sovereign.filter(c => c.region === R);
      const subs = [...new Set(list.map(c => c.subregion))].sort();
      html += `<optgroup label="${R}"><option value="R:${R}">All of ${R} (${list.length})</option>`;
      for (const sub of subs) {
        if (sub === R) continue;
        html += `<option value="S:${sub}">${sub} (${list.filter(c => c.subregion === sub).length})</option>`;
      }
      html += `</optgroup>`;
    }
    sel.innerHTML = html;
    sel.addEventListener('change', () => {
      S.region = sel.value;
      S.selected = null;
      $('#info').hidden = true;
      flyToRegion();
      updateSetup();
      requestDraw();
    });
  }

  const DESCS = {
    find: 'I name a country, you click it on the globe. Three tries, and a miss tells you how far off you were and in which direction.',
    name: 'The globe flies to a highlighted country and you name it. Wrong options are usually its neighbours, so you learn the whole neighbourhood.',
  };

  function showModeUI() {
    const explore = S.mode === 'explore';
    $('#explorebar').hidden = !explore;
    $('#setup').hidden = explore || !!S.quiz;
    if (!explore) {
      $('#setup-title').textContent = S.mode === 'find' ? 'Find it' : 'Name it';
      $('#setup-desc').textContent = DESCS[S.mode];
      $('#row-answer').hidden = S.mode !== 'name';
      $('#row-hints').hidden = S.mode !== 'find';
      updateSetup();
    }
    requestDraw();
  }

  function updateSetup() {
    const p = pool();
    const m = p.filter(c => level(c) === 'mastered').length;
    const label = S.region === 'World' ? 'the whole world' : $('#region').selectedOptions[0].textContent.replace(/\s*\(\d+\)$/, '');
    $('#setup-pool').innerHTML = `Playing <b>${label}</b>: ${p.length} countries, ${m} mastered. Change the region at the top right.`;
  }

  function setMode(mode) {
    if (S.quiz) { clearTimeout(S.quiz.autoNext); S.quiz = null; }
    S.mode = mode;
    S.flash = null;
    S.selected = null;
    $('#info').hidden = true;
    $('#prompt').hidden = true;
    $('#summary').hidden = true;
    $('#region').disabled = false;
    document.querySelectorAll('.mode').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    showModeUI();
  }

  function wire() {
    document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
    const seg = (id, key) => {
      const el = $(id);
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        el.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        S.opts[key] = b.dataset[key];
      });
    };
    seg('#seg-length', 'len'); seg('#seg-order', 'order'); seg('#seg-answer', 'answer'); seg('#seg-hints', 'hints');

    $('#start').addEventListener('click', () => startQuiz());
    $('#next').addEventListener('click', () => S.quiz && nextQuestion());
    $('#quit').addEventListener('click', () => { const q = S.quiz; if (q && q.results.length) endQuiz(); else quitToSetup(); });
    $('#q-choices').addEventListener('click', e => { const b = e.target.closest('button'); if (b) onChoice(b.dataset.id); });
    $('#q-typeform').addEventListener('submit', e => { e.preventDefault(); onType($('#q-type').value); });
    $('#q-giveup').addEventListener('click', () => { const q = S.quiz; if (q && !q.answered) { $('#q-type').disabled = true; reveal(''); } });

    $('#sum-again').addEventListener('click', () => { quitToSetup(); });
    $('#sum-missed-btn').addEventListener('click', () => { const m = S.quiz && S.quiz.missed; if (m && m.length) startQuiz(m); });
    $('#sum-missed').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const c = byId.get(b.dataset.id);
      flyToCountry(c, 0.2, 8); showInfo(c); flash(c, 3000);
    });

    $('#info').addEventListener('click', e => {
      if (e.target.closest('.close')) { $('#info').hidden = true; S.selected = null; requestDraw(); return; }
      const b = e.target.closest('button[data-id]'); if (!b) return;
      const c = byId.get(b.dataset.id);
      if (S.mode === 'explore') selectCountry(c);
      else { showInfo(c); flash(c, 2500); }
    });

    const dl = $('#country-list');
    dl.innerHTML = countries.filter(c => c.features.length || c.sovereign)
      .map(c => `<option value="${esc(c.name)}">`).join('');
    const search = $('#search');
    const go = () => {
      const c = matchCountry(norm(search.value));
      if (c) { selectCountry(c); search.blur(); }
    };
    search.addEventListener('change', go);
    search.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });

    $('#opt-labels').addEventListener('change', e => { S.labels = e.target.checked; requestDraw(); });
    $('#opt-mastery').addEventListener('change', e => { S.mastery = e.target.checked; requestDraw(); });
    $('#opt-spin').addEventListener('change', e => { S.spin = e.target.checked; });

    $('#zoom-in').addEventListener('click', () => { anim = null; setZoom(zoom * 1.5); });
    $('#zoom-out').addEventListener('click', () => { anim = null; setZoom(zoom / 1.5); });
    $('#zoom-reset').addEventListener('click', () => flyToRegion());

    $('#reset').addEventListener('click', () => {
      if (!confirm('Erase all your progress? This cannot be undone.')) return;
      progress = {}; save(); renderProgress(); updateSetup(); requestDraw();
    });

    document.addEventListener('keydown', e => {
      if (e.target.matches('input, select, textarea')) return;
      const q = S.quiz;
      if ((e.key === 'Enter' || e.key === ' ') && q && q.answered && !$('#next').hidden) { e.preventDefault(); nextQuestion(); return; }
      if (q && q.type === 'name' && !q.answered && /^[1-4]$/.test(e.key)) {
        const b = $('#q-choices').querySelectorAll('button')[+e.key - 1];
        if (b) onChoice(b.dataset.id);
      }
      if (e.key === 'Escape') { $('#info').hidden = true; S.selected = null; requestDraw(); }
    });

    window.addEventListener('resize', resize);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  }

  // ---------- Helpers ----------
  function $(s) { return document.querySelector(s); }
  function esc(s) { return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/^the\s+/, '').replace(/\bsaint\b/g, 'st').replace(/[^a-z]/g, '');
  }
  function lev(a, b) { // edit distance where a swap of two neighbouring letters counts as one typo
    if (Math.abs(a.length - b.length) > 3) return 99;
    const D = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) D[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) D[i][j] = Math.min(D[i][j], D[i - 2][j - 2] + 1);
      }
    }
    return D[a.length][b.length];
  }
  function matchCountry(n) {
    if (!n) return null;
    const pref = list => list.find(c => c.sovereign) || list[0] || null;
    const exact = pref(countries.filter(c => c.names.includes(n)));
    if (exact) return exact;
    let best = null, bd = Infinity;
    for (const c of countries) {
      const d = lev(n, norm(c.name));
      if (d < bd || (d === bd && c.sovereign && !best.sovereign)) { bd = d; best = c; }
    }
    return bd <= (n.length > 6 ? 2 : n.length > 3 ? 1 : 0) ? best : null;
  }
  function bearing([lon1, lat1], [lon2, lat2]) {
    const r = Math.PI / 180;
    const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
    const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }
  function compass(deg) {
    return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(deg / 45) % 8];
  }
  function flagImg(c, cls = '') {
    const code = (c.iso2 || '').toLowerCase();
    return `<img class="flag ${cls}" alt="Flag of ${esc(c.name)}" src="https://flagcdn.com/w160/${code}.png" onerror="this.replaceWith(document.createTextNode('${c.flag || ''}'))">`;
  }

  // ---------- Boot ----------
  buildRegionSelect();
  wire();
  renderProgress();
  resize();
  showModeUI();
  requestAnimationFrame(frame);

  // Small hook for automated tests and the curious.
  window.GlobeQuest = { state: S, project: lonlat => { updateProjection(); return projection(lonlat); } };
})();
