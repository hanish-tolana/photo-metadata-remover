/* Pixel Hush explainer scene: 43 s, 1920x1080, captions only.
   render(t) sets every element for time t, so the same t always gives the same frame.
   All values shown come from the real sample photo in test/fixtures/photo.jpg:
   12 hidden items, 3.8 KB -> 2.0 KB, picture data byte-for-byte identical (see test/scrub.test.js). */
(function () {
  'use strict';

  window.SCENE = { width: 1920, height: 1080, duration: 43, fps: 30 };
  const OWNER = new URLSearchParams(location.search).get('owner') || 'hanish-tolana';

  const $ = (id) => document.getElementById(id);
  const PW = 992;
  const PH = 624;

  // ---------------------------------------------------------------- helpers
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);
  const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const spring = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(11 * p));
  const fade = (t, a, b, c, d) => Math.min(prog(t, a, b), 1 - prog(t, c, d));
  const R = Math.round;
  const rng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let x = seed;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  // ---------------------------------------------------------------- the photo (an illustrated evening in Paris)
  function art(seed) {
    const r = rng(seed);
    let s = `<svg viewBox="0 0 ${PW} ${PH}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sky${seed}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#191248"/><stop offset=".34" stop-color="#43299c"/><stop offset=".58" stop-color="#a24f9c"/>
          <stop offset=".74" stop-color="#ff8a66"/><stop offset=".86" stop-color="#ffc58a"/>
        </linearGradient>
        <radialGradient id="sun${seed}"><stop offset="0" stop-color="#fff3d6"/><stop offset=".35" stop-color="#ffd59a" stop-opacity=".95"/><stop offset="1" stop-color="#ff9b6b" stop-opacity="0"/></radialGradient>
        <linearGradient id="river${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a3f9a"/><stop offset="1" stop-color="#160f38"/></linearGradient>
      </defs>
      <rect width="${PW}" height="${PH}" fill="url(#sky${seed})"/>`;
    for (let i = 0; i < 70; i++) s += `<circle cx="${(r() * PW).toFixed(1)}" cy="${(r() * 230).toFixed(1)}" r="${(0.6 + r() * 1.5).toFixed(2)}" fill="#fff" opacity="${(0.25 + r() * 0.7).toFixed(2)}"/>`;
    s += `<circle cx="250" cy="452" r="170" fill="url(#sun${seed})"/><circle cx="250" cy="452" r="52" fill="#fff0cf"/>`;
    // far skyline
    let x = -10;
    while (x < PW) {
      const w = 40 + r() * 70;
      const h = 60 + r() * 90;
      s += `<rect x="${x.toFixed(1)}" y="${(470 - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h + 80}" fill="#5b3a8c" opacity=".75"/>`;
      x += w - 2;
    }
    // the tower
    s += `<g fill="#1a1236">
      <path d="M612 548 C 650 470, 668 360, 680 250 L 686 150 L 688 104 L 692 104 L 694 150 L 700 250 C 712 360, 730 470, 768 548 L 742 548 C 728 512, 708 488, 690 486 C 672 488, 652 512, 638 548 Z"/>
      <rect x="652" y="392" width="76" height="12" rx="3"/><rect x="668" y="290" width="44" height="9" rx="3"/><rect x="684" y="88" width="12" height="20" rx="3"/>
    </g>
    <g stroke="#3d2b78" stroke-width="1.4" opacity=".9">`;
    for (let k = 0; k < 16; k++) {
      const y = 140 + k * 25;
      const half = 6 + (y - 120) * 0.17;
      s += `<path d="M${690 - half} ${y} L${690 + half} ${y + 25} M${690 + half} ${y} L${690 - half} ${y + 25}"/>`;
    }
    s += `</g><circle cx="690" cy="94" r="16" fill="#ffe3a6" opacity=".35"/><circle cx="690" cy="94" r="4" fill="#fff6dc"/>`;
    // near buildings with lit windows
    x = -6;
    while (x < PW) {
      const w = 74 + r() * 70;
      const top = 330 + r() * 110;
      if (x > 560 && x < 780) {
        x += 30;
        continue;
      }
      s += `<path d="M${x.toFixed(1)} ${(top + 20).toFixed(1)} L${(x + 10).toFixed(1)} ${top.toFixed(1)} L${(x + w - 10).toFixed(1)} ${top.toFixed(1)} L${(x + w).toFixed(1)} ${(top + 20).toFixed(1)} Z" fill="#2d1f55"/>`;
      s += `<rect x="${x.toFixed(1)}" y="${(top + 20).toFixed(1)}" width="${w.toFixed(1)}" height="${(548 - top - 20).toFixed(1)}" fill="#241844"/>`;
      for (let wy = top + 32; wy < 532; wy += 27) {
        for (let wx = x + 9; wx < x + w - 16; wx += 21) {
          const lit = r() < 0.48;
          s += `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="11" height="15" rx="1.5" fill="${lit ? '#ffcf7a' : '#3a2b66'}" opacity="${lit ? (0.55 + r() * 0.45).toFixed(2) : '.9'}"/>`;
        }
      }
      x += w + 4;
    }
    // quay and river with reflections
    s += `<rect x="0" y="546" width="${PW}" height="8" fill="#120c28"/><rect x="0" y="554" width="${PW}" height="${PH - 554}" fill="url(#river${seed})"/>`;
    for (let i = 0; i < 46; i++) {
      const rx = r() * PW;
      const ry = 562 + r() * 58;
      const near = Math.abs(rx - 250) < 120;
      s += `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${(10 + r() * 34).toFixed(1)}" height="2.4" rx="1.2" fill="${near ? '#ffe0a8' : '#ffb870'}" opacity="${(0.25 + r() * 0.6).toFixed(2)}"/>`;
    }
    return s + '</svg>';
  }

  function mapArt() {
    const r = rng(7);
    let s = '<rect width="500" height="166" fill="#121633"/><rect x="330" y="18" width="120" height="64" rx="14" fill="#1d5a3f" opacity=".55"/>';
    for (let i = 0; i < 26; i++) {
      const vertical = r() < 0.5;
      const p = r() * (vertical ? 500 : 176);
      const w = 1.5 + r() * 4;
      const tilt = (r() - 0.5) * 60;
      s += vertical
        ? `<path d="M${p.toFixed(1)} -10 L${(p + tilt).toFixed(1)} 190" stroke="#fff" stroke-opacity=".1" stroke-width="${w.toFixed(1)}"/>`
        : `<path d="M-10 ${p.toFixed(1)} L510 ${(p + tilt / 3).toFixed(1)}" stroke="#fff" stroke-opacity=".1" stroke-width="${w.toFixed(1)}"/>`;
    }
    s += '<path d="M-20 132 C 70 96, 150 158, 250 132 S 420 70, 520 104" stroke="#2f6bff" stroke-opacity=".6" stroke-width="16" fill="none" stroke-linecap="round"/>';
    return s;
  }

  // ---------------------------------------------------------------- tags (real values from the sample photo)
  const ICON = {
    location: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    people: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
    device: '<rect x="3" y="7" width="18" height="13" rx="3"/><path d="M8.5 7l1.2-2.2h4.6L15.5 7"/><circle cx="12" cy="13.5" r="3.5"/>',
    time: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    text: '<path d="M5 6.5h14M12 6.5V19M9 19h6"/>',
    hidden: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    software: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/>',
    more: '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>',
  };
  const TAGS = [
    { icon: 'location', sev: 'high', text: '48.85840, 2.29450', x: 420, y: 150 },
    { icon: 'location', sev: 'high', text: 'Paris, France', x: 486, y: 228 },
    { icon: 'people', sev: 'high', text: 'Jane Example', x: 70, y: 104 },
    { icon: 'more', sev: 'low', text: '+5 more', x: 56, y: 206 },
    { icon: 'device', sev: 'medium', text: 'TestCam X100', x: 116, y: 304 },
    { icon: 'time', sev: 'low', text: 'Jun 1, 14:22', x: 612, y: 62 },
    { icon: 'hidden', sev: 'medium', text: 'Hidden extra 1000 B', x: 520, y: 340 },
    { icon: 'text', sev: 'medium', text: '“Shot at home, do not share”', x: 236, y: 446 },
  ];
  // The real breakdown for the sample photo (same numbers the app shows): 12 in total.
  const CATS = [
    ['device', 'medium', 'Device 3', 3],
    ['location', 'high', 'Location 2', 2],
    ['people', 'high', 'Names 2', 2],
    ['software', 'low', 'Apps 2', 2],
    ['text', 'medium', 'Text 1', 1],
    ['hidden', 'medium', 'Extras 1', 1],
    ['time', 'low', 'Dates 1', 1],
  ];
  const SCAN_A = 4.2;
  const SCAN_B = 6.0;

  // ---------------------------------------------------------------- liquid glass lens (same method as app/fx.js)
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let defs;
  let n = 0;
  function lensMap(w, h, radius, bezel) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hw = w / 2;
    const hh = h / 2;
    const rr = Math.max(0, radius);
    for (let y = 0; y < h; y++) {
      const py = y + 0.5 - hh;
      const qy = Math.abs(py) - (hh - rr);
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hw;
        const qx = Math.abs(px) - (hw - rr);
        const ox = Math.max(qx, 0);
        const oy = Math.max(qy, 0);
        const dist = -(Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - rr);
        let dx = 0;
        let dy = 0;
        if (dist >= 0 && dist < bezel) {
          let nx;
          let ny;
          if (ox > 0 || oy > 0) {
            nx = ox * Math.sign(px);
            ny = oy * Math.sign(py);
          } else if (qx > qy) {
            nx = Math.sign(px);
            ny = 0;
          } else {
            nx = 0;
            ny = Math.sign(py);
          }
          const len = Math.hypot(nx, ny) || 1;
          const tt = 1 - dist / bezel;
          const k = 1 - Math.sqrt(1 - tt * tt);
          dx = (-nx / len) * k;
          dy = (-ny / len) * k;
        }
        const i = (y * w + x) * 4;
        d[i] = 128 + dx * 127;
        d[i + 1] = 128 + dy * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  function lensFilter(el) {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    const cs = getComputedStyle(el);
    const radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, h / 2, w / 2);
    const bezel = Math.max(6, Math.min(Math.min(h, w) * 0.32, 40));
    const strength = Math.min(26, bezel * 0.9);
    if (!defs) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.style.position = 'absolute';
      defs = document.createElementNS(SVG_NS, 'defs');
      svg.append(defs);
      document.body.append(svg);
    }
    const id = `lens-${++n}`;
    const f = document.createElementNS(SVG_NS, 'filter');
    const set = (node, attrs) => Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    set(f, { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
    const im = document.createElementNS(SVG_NS, 'feImage');
    set(im, { href: lensMap(w, h, radius, bezel), x: 0, y: 0, width: w, height: h, result: 'map', preserveAspectRatio: 'none' });
    f.append(im);
    const ch = [
      ['R', strength, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['G', strength * 0.93, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['B', strength * 0.86, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'],
    ];
    for (const [c, sc, m] of ch) {
      const dm = document.createElementNS(SVG_NS, 'feDisplacementMap');
      set(dm, { in: 'SourceGraphic', in2: 'map', scale: (sc * 2).toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G', result: `d${c}` });
      const cm = document.createElementNS(SVG_NS, 'feColorMatrix');
      set(cm, { in: `d${c}`, type: 'matrix', values: m, result: `c${c}` });
      f.append(dm, cm);
    }
    const b1 = document.createElementNS(SVG_NS, 'feBlend');
    set(b1, { in: 'cR', in2: 'cG', mode: 'screen', result: 'rg' });
    const b2 = document.createElementNS(SVG_NS, 'feBlend');
    set(b2, { in: 'rg', in2: 'cB', mode: 'screen' });
    f.append(b1, b2);
    defs.append(f);
    return `url(#${id})`;
  }

  function applyLens(el, lens) {
    el.style.setProperty('--lens', lens || lensFilter(el));
    el.classList.add('lensing');
  }

  // ---------------------------------------------------------------- build
  $('art').innerHTML = art(11);
  $('art2').innerHTML = art(11);
  $('art3').innerHTML = art(11);
  $('map-svg').innerHTML = mapArt();
  $('end-url').textContent = `${OWNER}.github.io/pixelhush`;

  const tagEls = TAGS.map((t) => {
    const el = document.createElement('span');
    el.className = `tag liquid tinted pill sev-${t.sev}`;
    el.innerHTML = `<span class="tag-ico"><svg viewBox="0 0 24 24">${ICON[t.icon]}</svg></span><span class="tag-text"></span><span class="tag-stamp">Removed</span>`;
    el.querySelector('.tag-text').textContent = t.text;
    el.style.left = `${t.x}px`;
    el.style.top = `${t.y}px`;
    $('tags').append(el);
    return el;
  });
  let cum = 0;
  const catEls = CATS.map(([icon, sev, label, k]) => {
    const el = document.createElement('span');
    el.className = `cat ${sev}`;
    el.innerHTML = `<svg viewBox="0 0 24 24">${ICON[icon]}</svg>`;
    el.append(label);
    $('cats').append(el);
    cum += k;
    return { el, at: cum };
  });
  // Faint glints where the secrets hide, before the scan.
  const glints = TAGS.map((t) => {
    const g = document.createElement('span');
    g.style.cssText = `position:absolute;left:${t.x + 22}px;top:${t.y + 20}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 0 18px 6px rgb(160 140 255 / 80%);opacity:0`;
    $('tags').append(g);
    return g;
  });

  const captions = [
    ['Every photo you share carries secrets.', 0.25, 3.95],
    ['Pixel Hush finds them…', 4.3, 7.4],
    ['Where you were. Who you are. Which phone.', 7.65, 11.75],
    ['…and removes them.', 12.0, 15.55],
    ['Hold the photo to see what was removed.', 15.8, 19.75],
    ['The picture stays identical.', 20.0, 23.55],
    ['Resize and shrink a whole batch.', 24.5, 28.3],
    ['Rename them all in one go.', 28.55, 32.0],
    ['Nothing is uploaded. Works offline.', 32.4, 36.85],
  ];

  let lensPlain = [];
  let lensGhost = [];

  async function setup() {
    await document.fonts.ready;
    await document.fonts.load('800 62px InterVariable');
    if (!document.fonts.check('16px InterVariable')) console.error('Inter font did not load');
    lensPlain = tagEls.map((el) => lensFilter(el));
    tagEls.forEach((el) => el.classList.add('ghost'));
    lensGhost = tagEls.map((el) => lensFilter(el));
    tagEls.forEach((el, i) => {
      el.classList.remove('ghost');
      applyLens(el, lensPlain[i]);
    });
    document.querySelectorAll('.liquid:not(.tag)').forEach((el) => applyLens(el));
    window.render = render;
  }

  // ---------------------------------------------------------------- render
  function render(t) {
    const cap = $('cap');
    const c = captions.find(([, a, b]) => t >= a - 0.01 && t <= b + 0.01);
    if (c) {
      const o = fade(t, c[1], c[1] + 0.28, c[2] - 0.28, c[2]);
      cap.textContent = c[0];
      cap.style.opacity = o.toFixed(3);
      cap.style.transform = `translateY(${R((1 - easeOut(prog(t, c[1], c[1] + 0.35))) * 14)}px)`;
    } else {
      cap.style.opacity = '0';
    }

    // --- main layer (scenes 1-4)
    const main = $('main');
    main.style.opacity = (1 - prog(t, 23.75, 24.25)).toFixed(3);
    main.style.visibility = t > 24.3 ? 'hidden' : 'visible';

    const card = $('card');
    const slide = 1 - easeInOut(prog(t, 3.85, 4.6));
    card.style.opacity = prog(t, 0, 0.5).toFixed(3);
    card.style.transform = `translate(${R(300 * slide)}px, ${R((1 - easeOut(prog(t, 0, 0.7))) * 30)}px)`;

    // glints before the scan
    glints.forEach((g, i) => {
      const ph = (t * 1.7 + i * 0.37) % 1;
      const o = fade(t, 1.1 + i * 0.12, 1.5 + i * 0.12, 3.9, 4.4) * (0.35 + 0.65 * Math.sin(ph * Math.PI));
      g.style.opacity = o.toFixed(3);
    });

    // file label
    $('file').style.opacity = (prog(t, 0.3, 0.7) * (1 - prog(t, 19.9, 20.15))).toFixed(3);

    // scan beam, grid, loupe
    const sp = prog(t, SCAN_A, SCAN_B);
    const beamE = easeInOut(sp);
    const scan = $('scan');
    scan.style.opacity = (t > SCAN_A && t < SCAN_B + 0.1 ? fade(sp, 0, 0.1, 0.86, 1) : 0).toFixed(3);
    scan.style.transform = `translateX(${R(-420 + beamE * (PW + 520))}px)`;
    $('grid').style.opacity = (t > SCAN_A && t < SCAN_B + 0.3 ? 0.85 * fade(t, SCAN_A, SCAN_A + 0.5, SCAN_B - 0.3, SCAN_B + 0.3) : 0).toFixed(3);
    const loupe = $('loupe');
    const L = 66;
    const lp = prog(t, SCAN_A, SCAN_B + 0.15);
    const lx = -L + easeInOut(lp) * (PW + 2 * L);
    const ly = PH * 0.48 + Math.sin(lp * Math.PI * 2.2) * PH * 0.2;
    loupe.style.opacity = (t > SCAN_A && t < SCAN_B + 0.2 ? fade(lp, 0, 0.12, 0.88, 1) : 0).toFixed(3);
    loupe.style.transform = `translate(${R(lx - L)}px, ${R(ly - L)}px)`;

    // tags: pop with the beam, pulse, hush into a vortex, come back ghosted when "held"
    const cx = PW / 2;
    const cy = PH / 2;
    const ghost = t >= 16.15 && t < 19.35;
    tagEls.forEach((el, i) => {
      const tg = TAGS[i];
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const ox = tg.x + w / 2;
      const oy = tg.y + h / 2;
      const ico = el.querySelector('.tag-ico');
      const text = el.querySelector('.tag-text');
      if (el.classList.contains('ghost') !== ghost) {
        el.classList.toggle('ghost', ghost);
        el.style.setProperty('--lens', ghost ? lensGhost[i] : lensPlain[i]);
      }
      let opacity = 0;
      let dx = 0;
      let dy = 0;
      let scale = 1;
      let textO = 1;
      let icoS = 1;
      const ti = SCAN_A + 0.15 + clamp(ox / PW) * (SCAN_B - SCAN_A - 0.35);
      if (t < 12.2) {
        const p = prog(t, ti, ti + 0.7);
        opacity = clamp(p * 3);
        dy = R((1 - spring(p)) * 28);
        icoS = 0.3 + 0.7 * spring(p);
      } else if (t < 16.15) {
        const s0 = 12.2 + i * 0.06;
        const p = prog(t, s0, s0 + 1.1);
        const k = easeInOut(p);
        textO = 1 - prog(t, s0, s0 + 0.28);
        const r0 = Math.hypot(ox - cx, oy - cy);
        const a0 = Math.atan2(oy - cy, ox - cx);
        const a = a0 + k * Math.PI * 0.95;
        const rr = r0 * Math.pow(1 - k, 1.4);
        dx = R(cx + Math.cos(a) * rr - ox);
        dy = R(cy + Math.sin(a) * rr - oy);
        scale = k < 0.2 ? 1 : 1 - ((k - 0.2) / 0.8) * 0.85;
        opacity = k < 0.62 ? 1 : 1 - (k - 0.62) / 0.38;
      } else if (ghost) {
        const s0 = 16.25 + i * 0.035;
        const p = prog(t, s0, s0 + 0.55);
        opacity = clamp(p * 2.5) * (1 - prog(t, 18.85, 19.25));
        const back = 1 - spring(p);
        dx = R((cx - ox) * 0.35 * back);
        dy = R((cy - oy) * 0.35 * back);
      }
      // location tags pulse red before they go
      const pulse = tg.icon === 'location' && t > 8.9 && t < 12.3 ? 0.5 - 0.5 * Math.cos(((t - 8.9) / 0.85) * Math.PI * 2) : 0;
      el.style.setProperty('--gb', `${R(26 + 26 * pulse)}px`);
      el.style.setProperty('--gs', `${R(-4 + 8 * pulse)}px`);
      el.style.opacity = opacity.toFixed(3);
      el.style.transform = `translate(${dx}px, ${dy}px)${scale !== 1 ? ` scale(${scale.toFixed(3)})` : ''}`;
      text.style.opacity = textO.toFixed(3);
      el.querySelector('.tag-stamp').style.opacity = textO.toFixed(3);
      ico.style.transform = icoS !== 1 ? `scale(${icoS.toFixed(3)})` : '';
    });

    // ripple and the "Clean" seal
    const rp = prog(t, 13.15, 13.95);
    $('ripple').style.opacity = (rp > 0 && rp < 1 ? (rp < 0.15 ? rp / 0.15 : 1 - (rp - 0.15) / 0.85) * 0.95 : 0).toFixed(3);
    $('ripple').style.transform = `scale(${(0.15 + 1.75 * easeOut(rp)).toFixed(3)})`;
    const sealP = prog(t, 13.5, 14.2);
    const sealO = clamp(sealP * 3) * (1 - prog(t, 16.15, 16.35)) + prog(t, 19.05, 19.35) * (t > 19 ? 1 : 0);
    $('seal').style.opacity = clamp(sealO).toFixed(3);
    $('seal').style.transform = `translateY(${R((1 - spring(sealP)) * 24)}px)`;
    $('seal-badge').style.transform = `scale(${(0.3 + 0.7 * spring(sealP)).toFixed(3)}) rotate(${R((1 - spring(sealP)) * -40)}deg)`;

    // press and hold
    const press = $('press');
    const pin = prog(t, 15.95, 16.3);
    const pout = prog(t, 18.8, 19.25);
    press.style.opacity = (t > 15.95 && t < 19.3 ? clamp(pin * 2) * (1 - pout) : 0).toFixed(3);
    press.style.transform = `translate(${300 - 48}px, ${392 - 48}px) scale(${(1.35 - 0.35 * easeOut(pin) + 0.7 * pout).toFixed(3)})`;

    // before/after comparison bar
    const bp = easeInOut(prog(t, 20.4, 23.2));
    const barO = fade(t, 20.15, 20.4, 23.35, 23.7);
    $('bar').style.opacity = barO.toFixed(3);
    $('bar').style.transform = `translateX(${R(PW * (0.08 + 0.84 * bp) - 17)}px)`;
    const la = $('lab-a');
    const lb = $('lab-b');
    la.style.opacity = barO.toFixed(3);
    lb.style.opacity = barO.toFixed(3);
    la.style.transform = 'translateX(22px)';
    lb.style.transform = `translateX(${PW - 22 - lb.offsetWidth}px)`;

    // map card
    const mapIn = prog(t, 4.85, 5.4);
    const mapCard = $('map-card');
    mapCard.style.opacity = easeOut(mapIn).toFixed(3);
    mapCard.style.transform = `translateX(${R((1 - easeOut(mapIn)) * 40)}px)`;
    const pinP = prog(t, 5.1, 5.7);
    const pinGone = prog(t, 12.3, 12.8);
    $('pin').style.opacity = (clamp(pinP * 3) * (1 - pinGone)).toFixed(3);
    $('pin').style.transform = `translateY(${R((1 - spring(pinP)) * -30)}px)`;
    const haloPh = ((t - 5.3) / 1.2) % 1;
    $('halo').style.opacity = (t > 5.3 ? (1 - haloPh) * 0.9 : 0).toFixed(3);
    $('halo').style.transform = `scale(${(0.3 + haloPh * 1.4).toFixed(3)})`;
    $('map-removed').style.opacity = prog(t, 13.2, 13.6).toFixed(3);
    $('coords').style.opacity = (1 - 0.6 * prog(t, 13.2, 13.6)).toFixed(3);
    $('coords').style.textDecoration = t > 13.4 ? 'line-through' : 'none';

    // stats card
    const statsIn = prog(t, 4.3, 4.8);
    const sc = $('stats-card');
    sc.style.opacity = easeOut(statsIn).toFixed(3);
    sc.style.transform = `translateX(${R((1 - easeOut(statsIn)) * 40)}px)`;
    const found = t < SCAN_A ? 0 : Math.floor(12 * easeOut(prog(t, SCAN_A + 0.2, SCAN_B + 0.1)) + 1e-9);
    const done = t >= 13.4;
    $('count').textContent = String(done ? 12 : found);
    $('count-label').textContent = done ? 'items removed' : 'items found';
    $('big').classList.toggle('done', done);
    $('big').style.opacity = (1 - Math.max(0, 1 - Math.abs(t - 13.4) / 0.18)).toFixed(3);
    catEls.forEach(({ el, at }) => {
      const shown = t >= SCAN_A && found >= at;
      el.style.opacity = shown ? (1 - prog(t, 13.1, 13.4)).toFixed(3) : '0';
    });
    const r1 = prog(t, 13.9, 14.35);
    $('row-size').style.opacity = r1.toFixed(3);
    $('row-size').style.transform = `translateY(${R((1 - easeOut(r1)) * 14)}px)`;
    const r2 = prog(t, 20.6, 21.05);
    const rowPix = $('row-pixels');
    rowPix.style.opacity = r2.toFixed(3);
    rowPix.style.transform = `translateY(${R((1 - easeOut(r2)) * 14)}px)`;
    const glow = t > 20.6 ? Math.max(0, 1 - Math.abs(t - 21.6) / 1.2) : 0;
    rowPix.style.boxShadow = `0 0 0 ${R(2 * glow)}px rgb(48 209 88 / 70%), 0 0 ${R(30 * glow)}px rgb(48 209 88 / ${(0.45 * glow).toFixed(2)})`;

    // --- scene 5: resize, reduce, rename (an example batch; the numbers are illustrative)
    const TOOLS_AT = 24.2;
    const TOOLS_LEN = 8;
    const s = t - TOOLS_AT;
    const tl = $('tools');
    tl.style.opacity = (easeOut(prog(s, 0, 0.6)) * (1 - prog(s, TOOLS_LEN - 0.25, TOOLS_LEN + 0.15))).toFixed(3);
    tl.style.visibility = s > -0.1 && s < TOOLS_LEN + 0.2 ? 'visible' : 'hidden';
    ['tool-1', 'tool-2', 'tool-3'].forEach((id, i) => {
      const p = prog(s, 0.1 + i * 0.18, 0.9 + i * 0.18);
      const el = $(id);
      el.style.opacity = clamp(p * 2.5).toFixed(3);
      el.style.transform = `translateY(${R((1 - spring(p)) * 40)}px)`;
    });
    // Resize: the photo shrinks inside the outline of its old size.
    const rz = easeInOut(prog(s, 1.3, 2.7));
    const scale = 1 - 0.603 * rz; // 4032 -> 1600
    $('rz-photo').style.transform = `scale(${scale.toFixed(4)})`;
    $('rz-photo').style.borderRadius = `${R(24 / scale)}px`;
    $('rz-dims').textContent = `${R(4032 - (4032 - 1600) * rz)} × ${R(3024 - (3024 - 1200) * rz)}`;
    $('rz-note').textContent = rz >= 1 ? 'longest side 1600' : rz > 0 ? 'resizing…' : 'original';
    // Reduce: the size counts down while the quality slider moves.
    const sz = easeInOut(prog(s, 2.3, 3.9));
    const kb = 3400 - (3400 - 412) * sz;
    $('sz-num').textContent = kb >= 1000 ? (kb / 1000).toFixed(1) : String(R(kb));
    $('sz-unit').textContent = kb >= 1000 ? 'MB' : 'KB';
    $('sz-fill').style.width = `${(100 - 87.9 * sz).toFixed(2)}%`;
    const q = 100 - 20 * sz;
    $('sz-thumb').style.left = `${q.toFixed(2)}%`;
    $('sz-line-fill').style.width = `${q.toFixed(2)}%`;
    $('sz-q').textContent = `${R(q)}%`;
    const chip = prog(s, 3.9, 4.5);
    $('sz-chip').style.opacity = clamp(chip * 3).toFixed(3);
    $('sz-chip').style.transform = `scale(${(0.7 + 0.3 * spring(chip)).toFixed(3)})`;
    // Rename: each old name slides out, the new one slides in.
    const pat = prog(s, 4.3, 4.9);
    $('rn-pattern').style.boxShadow = `0 0 0 ${R(3 * Math.sin(Math.PI * pat))}px rgb(143 125 255 / 80%)`;
    [1, 2, 3].forEach((n) => {
      const p = easeInOut(prog(s, 4.6 + n * 0.35, 5.2 + n * 0.35));
      const o = $(`rn-old-${n}`);
      const w = $(`rn-new-${n}`);
      o.style.opacity = (1 - p).toFixed(3);
      o.style.transform = `translateY(${R(-30 * p)}px)`;
      w.style.opacity = p.toFixed(3);
      w.style.transform = `translateY(${R(30 * (1 - p))}px)`;
    });

    const u = t - TOOLS_LEN; // the scenes after the tools keep their old timing, 8 s later
    // --- scene 6: offline
    const off = $('offline');
    const offIn = prog(u, 24.2, 24.8);
    const offOut = prog(u, 28.95, 29.35);
    off.style.opacity = (easeOut(offIn) * (1 - offOut)).toFixed(3);
    off.style.visibility = u > 24.1 && u < 29.4 ? 'visible' : 'hidden';
    $('device').style.transform = `translateY(${R((1 - easeOut(offIn)) * 30)}px)`;
    $('wire-path').setAttribute('stroke-dashoffset', String(R(-((u - 24) * 60) % 26)));
    $('wire').style.opacity = (1 - 0.6 * prog(u, 25.5, 25.9)).toFixed(3);
    $('slash').setAttribute('stroke-dashoffset', String(R(181 * (1 - easeOut(prog(u, 25.0, 25.6))))));
    ['chip-1', 'chip-2', 'chip-3'].forEach((id, i) => {
      const p = prog(u, 25.85 + i * 0.25, 26.55 + i * 0.25);
      const el = $(id);
      el.style.opacity = clamp(p * 3).toFixed(3);
      el.style.transform = `translateY(${R((1 - spring(p)) * 30)}px)`;
    });

    // --- scene 7: end card
    const end = $('end');
    end.style.visibility = u > 29.3 ? 'visible' : 'hidden';
    [
      ['end-icon', 29.4],
      ['end-title', 29.6],
      ['end-promise', 29.8],
      ['end-meta', 30.0],
      ['end-url', 30.2],
    ].forEach(([id, a]) => {
      const p = prog(u, a, a + 0.7);
      const el = $(id);
      el.style.opacity = clamp(p * 2.5).toFixed(3);
      const y = R((1 - spring(p)) * 34);
      el.style.transform = id === 'end-icon' ? `translateY(${y}px) scale(${(0.8 + 0.2 * spring(p)).toFixed(3)})` : `translateY(${y}px)`;
    });
  }

  setup();
})();
