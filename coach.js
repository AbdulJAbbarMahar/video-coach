// Photo analysis, editing and suggestions on RGBA pixel arrays. No dependencies.
(function (root) {
  const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const clamp = (v, lo = 0, hi = 255) => (v < lo ? lo : v > hi ? hi : v);
  const hex = (c) => '#' + c.map((v) => Math.round(clamp(v)).toString(16).padStart(2, '0')).join('');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

  // Parts of a landscape that can be edited on their own. Each has five sliders: skyLight, skyColour, skyWarmth, skyClarity, skyHue, plantsLight, ...
  const AREAS = ['sky', 'plants', 'water', 'ground', 'mountain', 'building'], AREA_SLIDERS = ['Light', 'Colour', 'Warmth', 'Clarity', 'Hue'];
  const areaDefaults = Object.fromEntries(AREAS.flatMap((a) => AREA_SLIDERS.map((s) => [a + s, 0])));

  const defaults = () => ({ ...areaDefaults, black: 0, white: 255, gamma: 1, temp: 0, tint: 0, highlights: 0, shadows: 0,
    contrast: 0, vibrance: 0, saturation: 0, shadowColor: '#1f3a5f', highlightColor: '#ffd9a0', grade: 0,
    subjectLight: 0, backgroundLight: 0, backgroundBlur: 0, sky: 0, vignette: 0, sharpen: 0,
    clarity: 0, texture: 0, dehaze: 0, noise: 0, skin: 0, newSky: 0, skyTop: '#2f6fb5', skyBottom: '#cfe4f5', hsl: {},
    expert: 0, eyes: 0, teeth: 0, underEye: 0, spots: 0, shine: 0, even: 0, redEye: 0, fringe: 0, glow: 0, grain: 0, match: 0,
    curve0: 0, curve1: 0, curve2: 0, curve3: 0, curve4: 0, midColor: '#808080', midGrade: 0,
    bw: 0, skyMatch: 60, bwRed: 0, bwYellow: 0, bwGreen: 0, bwBlue: 0 });

  const smooth = (lo, hi, v) => { const t = clamp((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };
  // The same "random" number for the same pixel every time, so grain does not flicker while a slider moves.
  const speck = (x, y) => {
    let n = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b); n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  // A curve through five movable points (black, dark, middle, light, white), as 256 output values. It never folds back.
  function toneCurve(p) {
    const y = [0, 1, 2, 3, 4].map((i) => i * 63.75 + p['curve' + i] * 0.5);
    for (let i = 1; i < 5; i++) y[i] = Math.max(y[i], y[i - 1]);
    const d = [0, 1, 2, 3].map((i) => y[i + 1] - y[i]), m = y.map((_, i) => (i === 0 ? d[0] : i === 4 ? d[3] : d[i - 1] * d[i] > 0 ? (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]) : 0));
    return Float32Array.from({ length: 256 }, (_, v) => {
      const i = Math.min(3, Math.floor(v / 63.75)), t = v / 63.75 - i, t2 = t * t, t3 = t2 * t;
      return clamp((2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * m[i] + (3 * t2 - 2 * t3) * y[i + 1] + (t3 - t2) * m[i + 1]);
    });
  }

  // How light a colour becomes in black and white: each colour family can be made lighter or darker.
  function greyOf(r, g, b, p) {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b), l = lum(r, g, b);
    if (d < 4) return l;
    const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const near = (at, reach) => Math.max(0, 1 - Math.abs(((h - at + 540) % 360) - 180) / reach);
    return clamp(l + (d / 255) * 1.2 * (near(0, 60) * p.bwRed + near(50, 50) * p.bwYellow + near(120, 70) * p.bwGreen + near(220, 75) * p.bwBlue));
  }

  const HUES = { red: 0, orange: 30, yellow: 60, green: 120, aqua: 180, blue: 225, purple: 280, pink: 320 };

  // Colour mixer: shift hue, saturation and lightness of one colour family, like Lightroom's HSL panel.
  function mix(c, hsl) {
    const max = Math.max(...c), min = Math.min(...c), d = max - min;
    if (d < 8) return c;
    const [r, g, b] = c;
    let h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    let l = (max + min) / 510, s = d / 255 / (1 - Math.abs(2 * l - 1));
    let dh = 0, ds = 0, dl = 0;
    for (const [name, [hue, sat, light]] of Object.entries(hsl)) {
      const w = Math.max(0, 1 - Math.abs(((h - HUES[name] + 540) % 360) - 180) / 45);
      dh += w * hue * 0.3; ds += (w * sat) / 100; dl += (w * light) / 300;
    }
    if (!dh && !ds && !dl) return c;
    h = (h + dh + 360) % 360; s = clamp(s * (1 + ds), 0, 1); l = clamp(l + dl * Math.min(1, d / 80), 0, 1);
    const a = s * Math.min(l, 1 - l);
    return [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); });
  }

  const isSkin = (r, g, b) => r > 60 && r > g && g > b * 0.9 && r - b > 15 && r - g < 90 && g > r * 0.45;

  // The sky: smooth, bright or blue pixels connected to the top edge. Returns a mask like the subject mask.
  function skyMask(px, w, h) {
    const data = new Float32Array(w * h), stack = [];
    const like = (i) => { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]; return (b >= r && b > 110) || lum(r, g, b) > 185; };
    for (let x = 0; x < w; x++) if (like(x)) { data[x] = 1; stack.push(x); }
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (n < 0 || n >= w * h || data[n] || !like(n)) continue;
        if (Math.abs(px[n * 4] - px[i * 4]) + Math.abs(px[n * 4 + 1] - px[i * 4 + 1]) + Math.abs(px[n * 4 + 2] - px[i * 4 + 2]) > 24) continue;
        data[n] = 1; stack.push(n);
      }
    }
    return { data, w, h, share: data.reduce((a, b) => a + b, 0) / (w * h) };
  }

  // Grain level: typical difference between neighbours in the flattest half of the picture.
  function noiseLevel(px, w, h) {
    const d = [];
    for (let y = 0; y < h - 1; y += 2) for (let x = 0; x < w - 1; x += 2) {
      const i = (y * w + x) * 4;
      const here = lum(px[i], px[i + 1], px[i + 2]);
      d.push(Math.abs(here - lum(px[i + 4], px[i + 5], px[i + 6])) + Math.abs(here - lum(px[i + w * 4], px[i + w * 4 + 1], px[i + w * 4 + 2])));
    }
    d.sort((a, b) => a - b);
    return d.length ? d[d.length >> 2] : 0;
  }

  // Degrees to rotate so a nearly level horizon or table edge becomes level (0 if unsure).
  function horizon(px, w, h) {
    // Try each angle: add up the light-to-dark steps along parallel lines. A real horizon adds up sharply at one angle only.
    const step = Math.max(1, Math.round(Math.max(w, h) / 450)), l = blurLight(px, w, h, step), turns = [], cx = w / 2;
    for (let a = -10; a <= 10; a += 0.5) {
      const slope = Math.tan((a * Math.PI) / 180), rows = Math.ceil(h / step) + 2, left = new Float64Array(rows), right = new Float64Array(rows);
      for (let y = step; y < h - step; y += step) for (let x = 0; x < w; x += step) {
        const rise = l[(y + step) * w + x] - l[(y - step) * w + x], row = Math.round((y - (x - cx) * slope) / step);
        if (row < 0 || row >= rows) continue;
        const v = clamp(rise, -30, 30); // one bright object must not outvote a long line
        if (x < cx) left[row] += v; else right[row] += v;
      }
      // The line has to be there in both halves of the picture, at the same height.
      let both = 0;
      for (let r = 0; r < rows; r++) both += Math.max(0, left[r] * right[r]);
      turns.push({ a, score: (2 * Math.sqrt(both) * step) / w });
    }
    const top = turns.reduce((m, t) => (t.score > m.score ? t : m)), away = turns.filter((t) => Math.abs(t.a - top.a) >= 3).map((t) => t.score);
    return { angle: top.a, strength: top.score, sharp: top.score / Math.max(0.01, Math.max(...away)) };
  }

  // On 132 real photos tilted on purpose this spoke up 13 times and was right 10 times, so it is only ever a suggestion.
  function tilt(px, w, h) {
    const { angle, strength, sharp } = horizon(px, w, h);
    return strength > 12 && sharp > 1.6 && Math.abs(angle) >= 1 && Math.abs(angle) <= 8 ? -angle : 0;
  }

  // mask = { data: Float32Array (1 = subject), w, h }, sampled bilinearly so it fits any image size.
  function maskAt(m, u, v) {
    const x = u * (m.w - 1), y = v * (m.h - 1), x0 = x | 0, y0 = y | 0;
    const x1 = Math.min(x0 + 1, m.w - 1), y1 = Math.min(y0 + 1, m.h - 1), fx = x - x0, fy = y - y0;
    const d = m.data, a = d[y0 * m.w + x0], b = d[y0 * m.w + x1], c = d[y1 * m.w + x0], e = d[y1 * m.w + x1];
    return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
  }

  // Three box passes are close to a Gaussian blur.
  function blur(px, w, h, r, alpha) {
    return boxes(Float32Array.from(px), w, h, 4, alpha ? 4 : 3, r);
  }

  // Brightness only, one value per pixel: a quarter of the work.
  function blurLight(px, w, h, r) {
    const l = new Float32Array(w * h);
    for (let j = 0, i = 0; j < l.length; j++, i += 4) l[j] = lum(px[i], px[i + 1], px[i + 2]);
    return boxes(l, w, h, 1, 1, r);
  }

  // Three box blurs in each direction look the same as a smooth one and take the same time at any radius.
  function boxes(src, w, h, size, channels, r) {
    let dst = src.slice();
    const pass = (n, lines, step, stride) => {
      const last = (n - 1) * step, reach = Math.min(r, n - 1), k = 1 / (2 * r + 1);
      for (let l = 0; l < lines; l++) for (let c = 0; c < channels; c++) {
        const base = l * stride + c, first = src[base], end = src[base + last];
        let sum = first * (r + 1);
        for (let i = 1; i <= r; i++) sum += i <= reach ? src[base + i * step] : end;
        for (let i = 0, at = base; i < n; i++, at += step) {
          dst[at] = sum * k;
          sum += (i + r + 1 < n ? src[at + (r + 1) * step] : end) - (i - r > 0 ? src[at - r * step] : first);
        }
      }
      [src, dst] = [dst, src];
    };
    for (let i = 0; i < 3; i++) { pass(w, h, size, w * size); pass(h, w, w * size, size); }
    return src;
  }

  // Brightness gains for the temperature and tint sliders, kept neutral in overall brightness.
  function whiteBalance(temp, tint) {
    const g = [1 + temp / 200, 1 + tint / 200, 1 - temp / 200], l = lum(...g);
    return g.map((v) => v / l);
  }

  // extra = { mask, light, expert, face, areas, own, depth, skyPhoto, match }: subject mask, dodge-and-burn map, learned colour table,
  // face-region maps, landscape masks, masks the user made, distance map (1 = near), picture for a new sky, colours to copy from another photo.
  function render(px, w, h, p, { mask, light, expert, face, areas, own, depth, skyPhoto, match } = {}) {
    const out = new Uint8ClampedArray(px), size = Math.max(w, h);
    if (p.noise) denoise(out, w, h, p.noise / 100);
    const [gr, gg, gb] = whiteBalance(p.temp, p.tint);
    const span = Math.max(1, p.white - p.black), tone = new Float32Array(1024);
    for (let v = 0; v < 1024; v++) tone[v] = 255 * Math.pow(clamp(((v / 2 - p.black) * 255) / span) / 255, 1 / p.gamma);
    const at = (v) => tone[v < 0 ? 0 : v > 511 ? 1023 : (v * 2) | 0];
    const sc = rgb(p.shadowColor), hc = rgb(p.highlightColor), top = rgb(p.skyTop), bottom = rgb(p.skyBottom);
    const sky = p.newSky ? (areas?.sky ? { m: areas.sky, end: lowest(areas.sky) } : skyMask(px, w, h)) : null, mixing = Object.keys(p.hsl).length > 0;
    const haze = p.dehaze / 100, contrast = p.contrast / 100, grade = p.grade / 100, shadows = p.shadows / 100, highlights = p.highlights / 100;
    const every = { ...areas, ...own }, slider = (a, s) => p[a + s] || 0;
    const parts = Object.keys(every).filter((a) => AREA_SLIDERS.some((s) => p[a + s])).map((a) => ({ m: every[a], light: slider(a, 'Light') / 150, colour: slider(a, 'Colour') / 100, warmth: slider(a, 'Warmth') / 200, clarity: slider(a, 'Clarity'), hue: slider(a, 'Hue') }));
    const curve5 = [0, 1, 2, 3, 4].some((i) => p['curve' + i]) ? toneCurve(p) : null, mid = rgb(p.midColor), middle = p.midGrade / 100, grey = p.bw / 100;
    const copy = p.match && match ? p.match / 100 : 0;
    // A new sky takes on part of the light of the sky it replaces, or it looks pasted in.
    const skyLook = sky && skyPhoto ? copyLook(lookOf(skyPhoto.data), lookOf(px, (j) => (sky.m ? maskAt(sky.m, (j % w) / Math.max(1, w - 1), Math.floor(j / w) / Math.max(1, h - 1)) : sky.data[j]))) : null;
    const learned = expert ? p.expert / 100 : 0, L = expert?.data, n = expert?.size, n2 = n * n, n3 = n2 * n;
    const soft = (a, b) => (b < 0.5 ? a - (1 - 2 * b) * a * (1 - a) : a + (2 * b - 1) * (Math.sqrt(a) - a));
    for (let y = 0, i = 0; y < h; y++) {
      const v = h > 1 ? y / (h - 1) : 0.5;
      for (let x = 0; x < w; x++, i += 4) {
        const u = w > 1 ? x / (w - 1) : 0.5;
        let r = out[i] * gr, g = out[i + 1] * gg, b = out[i + 2] * gb;
        if (learned) {
          const k = (n - 1) / 255, R = Math.min(r, 255) * k, G = Math.min(g, 255) * k, B = Math.min(b, 255) * k;
          const r0 = Math.min(R | 0, n - 2), g0 = Math.min(G | 0, n - 2), b0 = Math.min(B | 0, n - 2), fr = R - r0, fg = G - g0, fb = B - b0;
          const j = b0 * n2 + g0 * n + r0;
          const pick = (o) => {
            const q = o + j, m = (z) => (L[z] * (1 - fr) + L[z + 1] * fr);
            return (m(q) * (1 - fg) + m(q + n) * fg) * (1 - fb) + (m(q + n2) * (1 - fg) + m(q + n2 + n) * fg) * fb;
          };
          const lr = pick(0), lg = pick(n3), lb = pick(2 * n3);
          r += (lr - r) * learned; g += (lg - g) * learned; b += (lb - b) * learned;
        }
        // Strong brightening pulls neighbouring shades apart, which shows as bands in skies. A little speckle of the same size hides them.
        const before = lum(r, g, b), wide = at(before + 0.5) - at(before - 0.5), dither = wide > 1.6 && !p.plain ? (speck(x, y) - 0.5) * Math.min(6, wide) : 0;
        r = at(r) + dither; g = at(g) + dither; b = at(b) + dither;
        if (curve5) { r = curve5[clamp(r) | 0]; g = curve5[clamp(g) | 0]; b = curve5[clamp(b) | 0]; }
        let l = lum(r, g, b) / 255, gain = 1;
        const lift = shadows * 90 * (1 - l) ** 2 * Math.min(1, l * 6) + highlights * 90 * l * l * (highlights < 0 ? Math.min(1, (1 - l) * 8) : 1); // pure white stays white, not grey
        const m = mask ? maskAt(mask, u, v) : 0;
        if (mask) gain += (m * p.subjectLight + (1 - m) * p.backgroundLight) / 150;
        if (light) gain += maskAt(light, u, v) * 0.5;
        let areaColour = 0, areaWarmth = 0; // darkening a sky leaves white clouds white
        for (const a of parts) { const k = maskAt(a.m, u, v); gain += k * a.light * (a.light < 0 ? Math.min(1, (1 - l) * 5) : 1); areaColour += k * a.colour; areaWarmth += k * a.warmth; }
        // The top gradient spares the subject, so heads against the sky do not go dark, and trees and mountains when the sky was found.
        if (p.sky && v < 0.55) gain -= (p.sky / 100) * 0.45 * (1 - v / 0.55) * (1 - m) * (areas ? (areas.sky ? maskAt(areas.sky, u, v) : 0) : 1);
        if (p.vignette) gain -= (p.vignette / 100) * 0.6 * clamp(((u - 0.5) ** 2 + (v - 0.5) ** 2) * 2.4 - 0.2, 0, 1);
        if (contrast || lift || gain !== 1) {
          const curve = (c) => { const a = clamp((c + lift) * gain) / 255; return 255 * (a + contrast * (a * a * (3 - 2 * a) - a)); };
          r = curve(r); g = curve(g); b = curve(b);
        }
        if (areaWarmth) { r *= 1 + areaWarmth; b *= 1 - areaWarmth; }
        l = lum(r, g, b);
        const max = Math.max(r, g, b), sat = max ? (max - Math.min(r, g, b)) / max : 0;
        // Vibrance lifts dull colours more than rich ones, which protects skin and skies.
        const s = 1 + p.saturation / 100 + (p.vibrance / 100) * (1 - sat) + haze * 0.25 + (areaColour < 0 ? areaColour : areaColour * (1 - sat));
        if (s !== 1) { r = clamp(l + (r - l) * s); g = clamp(l + (g - l) * s); b = clamp(l + (b - l) * s); }
        for (const a of parts) if (a.hue) {
          const k = maskAt(a.m, u, v);
          if (k > 0.01) { const c = turnHue(r, g, b, a.hue * 1.8); r += (c[0] - r) * k; g += (c[1] - g) * k; b += (c[2] - b) * k; }
        }
        if (haze) { const d = 1 - (50 * haze) / 255; r = clamp((r - 40 * haze) / d); g = clamp((g - 40 * haze) / d); b = clamp((b - 40 * haze) / d); }
        if (mixing) [r, g, b] = mix([r, g, b], p.hsl);
        if (grade) {
          const t = l / 255, f = (c, k) => { const a = clamp(c) / 255; return 255 * (a + grade * (soft(a, (sc[k] * (1 - t) + hc[k] * t) / 255) - a)); };
          r = f(r, 0); g = f(g, 1); b = f(b, 2);
        }
        if (middle) {
          const t = l / 255, k = middle * 4 * t * (1 - t);
          r = clamp(r + (mid[0] - 128) * k * 0.6); g = clamp(g + (mid[1] - 128) * k * 0.6); b = clamp(b + (mid[2] - 128) * k * 0.6);
        }
        if (copy) {
          const c = toLook(r, g, b, match);
          r = clamp(r + (c[0] - r) * copy); g = clamp(g + (c[1] - g) * copy); b = clamp(b + (c[2] - b) * copy);
        }
        if (grey) { const y0 = greyOf(r, g, b, p); r += (y0 - r) * grey; g += (y0 - g) * grey; b += (y0 - b) * grey; }
        const skyHere = sky ? (sky.m ? maskAt(sky.m, u, v) : sky.data[y * w + x]) : 0;
        if (skyHere && skyPhoto) {
          const c = fitted(colourAt(skyPhoto, u, clamp(v / (sky.end ?? 1), 0, 1), w / Math.max(1, h * (sky.end ?? 1))), skyLook, p.skyMatch / 100), a = (skyHere * p.newSky) / 100;
          r += (c[0] - r) * a; g += (c[1] - g) * a; b += (c[2] - b) * a;
        } else if (skyHere) {
          const t = clamp(v * 1.8, 0, 1), a = (skyHere * p.newSky) / 100;
          r += (top[0] * (1 - t) + bottom[0] * t - r) * a; g += (top[1] * (1 - t) + bottom[1] * t - g) * a; b += (top[2] * (1 - t) + bottom[2] * t - b) * a;
        }
        if (face) {
          // Eyes: a touch brighter. Teeth: less yellow, a touch brighter. Under the eyes: lift the shadow.
          const eye = p.eyes && maskAt(face.eyes, u, v), tooth = p.teeth && maskAt(face.teeth, u, v), under = p.underEye && maskAt(face.under, u, v);
          const pupil = p.redEye && maskAt(face.eyes, u, v);
          if (pupil && r > 70 && r > 1.8 * Math.max(g, b)) r += ((g + b) / 2 - r) * pupil * (p.redEye / 100); // flash reflected by the eye
          if (eye) { const k = 1 + (eye * p.eyes) / 350; r *= k; g *= k; b *= k; }
          if (under) { const k = 1 + (under * p.underEye) / 350; r *= k; g *= k; b *= k; }
          if (tooth) {
            const white = lum(r, g, b), yellow = clamp((Math.min(r, g) - b) / 40, 0, 1) * (white > 70 ? 1 : 0), k = (tooth * yellow * p.teeth) / 100;
            r += (white - r) * 0.6 * k; g += (white - g) * 0.6 * k; b += (white - b) * 0.6 * k;
            r *= 1 + 0.12 * k; g *= 1 + 0.12 * k; b *= 1 + 0.12 * k;
          }
        }
        out[i] = r; out[i + 1] = g; out[i + 2] = b;
      }
    }
    const each = (fn) => { for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) fn(i, w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0); };
    if (p.spots && face) {
      // Heal red spots: swap their colour for the clean skin around them and keep the fine texture on top.
      const r = Math.max(2, Math.round(size / 70), ...(face.spots.spots ?? []).map((s) => Math.round(s.r * w))), near = new Uint8ClampedArray(out);
      each((i, u, v) => { near[i + 3] = 255; const s = maskAt(face.spots, u, v); if (s > 0.02) near[i] = near[i + 1] = near[i + 2] = near[i + 3] = 0; });
      const clean = blur(near, w, h, r, true), own = blur(out, w, h, Math.max(1, Math.round(size / 1500)));
      each((i, u, v) => {
        const a = (maskAt(face.spots, u, v) * p.spots) / 100, part = clean[i + 3] / 255;
        if (a && part > 0.05) for (let k = 0; k < 3; k++) out[i + k] += (clean[i + k] / part - own[i + k]) * a;
      });
    }
    if (p.even && face) {
      // Dodge and burn as retouchers do it: calm the light and dark patches on skin that are bigger than pores and smaller than the face.
      const wide = size * (face.width || 0.2), fine = blurLight(out, w, h, Math.max(1, Math.round(wide * 0.025))), broad = blurLight(out, w, h, Math.max(2, Math.round(wide * 0.1)));
      each((i, u, v) => {
        const d = fine[i >> 2] - broad[i >> 2], a = maskAt(face.skin, u, v) * (p.even / 100) * (1 - smooth(6, 20, Math.abs(d))); // strong steps are features, not patches
        if (a) for (let k = 0; k < 3; k++) out[i + k] -= d * a;
      });
    }
    if (p.shine && face) {
      // Shine is a small patch that is brighter and paler than the skin around it. Light that falls on one side of a face is not.
      const wide = size * (face.width || 0.2), broad = blur(out, w, h, Math.max(3, Math.round(wide * 0.1))), near = blur(out, w, h, Math.max(1, Math.round(wide * 0.02))); // near hides the colour blocks of JPG files
      const rich = (r, g, b) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, r, g, b);
      each((i, u, v) => {
        const l = lum(near[i], near[i + 1], near[i + 2]), around = lum(broad[i], broad[i + 1], broad[i + 2]);
        const pale = 1 - rich(near[i], near[i + 1], near[i + 2]) / Math.max(0.05, rich(broad[i], broad[i + 1], broad[i + 2]));
        const a = maskAt(face.skin, u, v) * (p.shine / 100) * smooth(8, 40, l - around) * smooth(0.15, 0.6, pale) * smooth(120, 180, l);
        if (a > 0.01) for (let k = 0; k < 3; k++) out[i + k] += (broad[i + k] * (1 + (l / around - 1) * 0.25) - out[i + k]) * a;
      });
    }
    if (p.fringe) {
      // Purple and green edges from the lens: only next to strong edges, only those two colours.
      const wide = blurLight(out, w, h, Math.max(1, Math.round(size / 500))), step = new Float32Array(w * h);
      for (let j = 0, i = 0; j < step.length; j++, i += 4) step[j] = Math.abs(lum(out[i], out[i + 1], out[i + 2]) - wide[j]);
      const edge = boxes(step, w, h, 1, 1, Math.max(1, Math.round(size / 400)));
      each((i) => {
        const r = out[i], g = out[i + 1], b = out[i + 2], purple = Math.min(r, b) - g, green = g - Math.max(r, b);
        const a = (p.fringe / 100) * smooth(4, 14, edge[i >> 2]);
        if (a && purple > 8 && b > r * 0.8) { out[i] -= purple * a; out[i + 2] -= Math.min(purple, b - g) * a; }
        else if (a && green > 14) out[i + 1] -= green * a * 0.8;
      });
    }
    if (p.skin) {
      // Even out blotches but put the fine texture back: the idea behind frequency separation.
      const fine = blur(out, w, h, Math.max(1, Math.round(size / 700))), broad = blur(out, w, h, Math.max(2, Math.round(size / 110)));
      each((i, u, v) => {
        let a = p.skin / 100;
        if (face) a *= maskAt(face.skin, u, v);
        else if (!isSkin(out[i], out[i + 1], out[i + 2]) || (mask && maskAt(mask, u, v) < 0.5)) a = 0;
        if (!a) return;
        // Only small differences are smoothed, so the nose, lips and jaw keep their shape.
        const d = Math.abs(lum(fine[i], fine[i + 1], fine[i + 2]) - lum(broad[i], broad[i + 1], broad[i + 2])), t = a * Math.max(0, 1 - d / 28);
        for (let k = 0; k < 3; k++) out[i + k] += (broad[i + k] - fine[i + k]) * t;
      });
    }
    for (const [amount, radius] of [[p.clarity, size / 60], [p.texture, size / 400]]) {
      if (!amount) continue;
      const wide = blurLight(out, w, h, Math.max(1, Math.round(radius)));
      each((i, u, v) => {
        // Go easy on skin, and cap the push at strong edges so no bright halo appears.
        const a = (amount / 150) * (face ? 1 - 0.8 * maskAt(face.skin, u, v) : 1);
        const d = lum(out[i], out[i + 1], out[i + 2]) - wide[i >> 2], push = (a * d) / (1 + Math.abs(d) / 40);
        out[i] += push; out[i + 1] += push; out[i + 2] += push;
      });
    }
    const crisp = parts.filter((a) => a.clarity);
    if (crisp.length) {
      const wide = blurLight(out, w, h, Math.max(1, Math.round(size / 60)));
      each((i, u, v) => {
        let a = 0;
        for (const part of crisp) a += (maskAt(part.m, u, v) * part.clarity) / 150;
        if (!a) return;
        const d = lum(out[i], out[i + 1], out[i + 2]) - wide[i >> 2], push = (a * d) / (1 + Math.abs(d) / 40);
        out[i] += push; out[i + 1] += push; out[i + 2] += push;
      });
    }
    if (p.backgroundBlur && mask) {
      // Blur only what is behind: with the subject in it, its colours would spill out as a halo.
      const behind = (r) => {
        const src = new Float32Array(w * h * 4);
        each((i, u, v) => { const k = Math.max(0.004, 1 - maskAt(mask, u, v)) ** 2; for (let c = 0; c < 3; c++) src[i + c] = out[i + c] * k; src[i + 3] = k; });
        const soft = boxes(src, w, h, 4, 4, Math.max(1, Math.round(r)));
        for (let i = 0; i < soft.length; i += 4) for (let c = 0; c < 3; c++) soft[i + c] /= soft[i + 3];
        return soft;
      };
      const r = (size * p.backgroundBlur) / 6000, wide = behind(depth ? r * 1.5 : r);
      if (!depth) each((i, u, v) => { const bg = 1 - maskAt(mask, u, v); for (let k = 0; k < 3; k++) out[i + k] += (wide[i + k] - out[i + k]) * bg; });
      else {
        // Like a real lens: sharp at the subject's distance, softer the further something is from it.
        const some = behind(r / 2), focus = depthOf(depth, mask);
        each((i, u, v) => {
          const t = clamp((Math.abs(maskAt(depth, u, v) - focus) - 0.06) * 2.6, 0, 1) * (1 - maskAt(mask, u, v)), near = Math.min(1, t * 2), far = Math.max(0, t * 2 - 1);
          if (t) for (let k = 0; k < 3; k++) { const c = out[i + k] + (some[i + k] - out[i + k]) * near; out[i + k] = c + (wide[i + k] - c) * far; }
        });
      }
    }
    if (p.sharpen) {
      const wide = blurLight(out, w, h, Math.max(1, Math.round(size / 1200)));
      each((i, u, v) => {
        const d = lum(out[i], out[i + 1], out[i + 2]) - wide[i >> 2];
        // Leave flat areas alone (that is only grain) and hold back on skin.
        if (Math.abs(d) < 1.5) return;
        const push = clamp(d * (p.sharpen / 60) * (face ? 1 - 0.7 * maskAt(face.skin, u, v) : 1), -30, 30);
        out[i] += push; out[i + 1] += push; out[i + 2] += push;
      });
    }
    if (p.glow) {
      const wide = blur(out, w, h, Math.max(1, Math.round(size / 45))), a = p.glow / 100;
      each((i) => { for (let k = 0; k < 3; k++) { const c = out[i + k]; out[i + k] = c + (255 - ((255 - c) * (255 - wide[i + k])) / 255 - c) * a * smooth(60, 220, wide[i + k]); } });
    }
    if (p.grain) {
      // Film grain has the same look at any photo size and is strongest in the middle tones.
      const cell = Math.max(1, size / 1600);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const l = lum(out[i], out[i + 1], out[i + 2]) / 255, cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        const n = (speck(cx, cy) + speck(cx + 7919, cy + 104729) - 1) * p.grain * 0.45 * (0.35 + 2.6 * l * (1 - l));
        out[i] += n; out[i + 1] += n; out[i + 2] += n;
      }
    }
    return out;
  }

  // Turn a colour around the colour wheel and keep its brightness.
  function turnHue(r, g, b, degrees) {
    const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = -Math.sin(a), y = 0.299 * r + 0.587 * g + 0.114 * b, i = 0.596 * r - 0.274 * g - 0.322 * b, q = 0.211 * r - 0.523 * g + 0.312 * b;
    const i2 = i * c - q * s, q2 = i * s + q * c;
    return [clamp(y + 0.956 * i2 + 0.621 * q2), clamp(y - 0.272 * i2 - 0.647 * q2), clamp(y - 1.106 * i2 + 1.703 * q2)];
  }

  // Where a mask ends at the bottom, as a fraction of the height.
  function lowest(m) {
    for (let y = m.h - 1; y >= 0; y--) { let on = 0; for (let x = 0; x < m.w; x++) on += m.data[y * m.w + x]; if (on > m.w * 0.02) return Math.max(0.05, (y + 1) / m.h); }
    return 1;
  }

  // Colour of a picture { w, h, data } stretched to cover a frame of the given shape, keeping its proportions.
  function colourAt(pic, u, v, shape) {
    const own = pic.w / pic.h, x = shape > own ? u : 0.5 + (u - 0.5) * (shape / own), y = shape > own ? 0.5 + (v - 0.5) * (own / shape) : v;
    const px = clamp(x, 0, 1) * (pic.w - 1), py = clamp(y, 0, 1) * (pic.h - 1), x0 = px | 0, y0 = py | 0, x1 = Math.min(x0 + 1, pic.w - 1), y1 = Math.min(y0 + 1, pic.h - 1), fx = px - x0, fy = py - y0, d = pic.data;
    return [0, 1, 2].map((c) => (d[(y0 * pic.w + x0) * 4 + c] * (1 - fx) + d[(y0 * pic.w + x1) * 4 + c] * fx) * (1 - fy) + (d[(y1 * pic.w + x0) * 4 + c] * (1 - fx) + d[(y1 * pic.w + x1) * 4 + c] * fx) * fy);
  }

  // Distance of the subject.
  function depthOf(depth, mask) {
    let sum = 0, on = 0;
    for (let y = 0; y < depth.h; y += 2) for (let x = 0; x < depth.w; x += 2) { const m = maskAt(mask, x / (depth.w - 1), y / (depth.h - 1)); sum += m * depth.data[y * depth.w + x]; on += m; }
    return on ? sum / on : 1;
  }

  // Average brightness, contrast and colour of a picture, and how to get from one picture's to another's.
  function lookOf(px, weight) {
    let n = 1e-6, l = 0, l2 = 0, r = 0, b = 0, c = 0;
    for (let i = 0; i < px.length; i += 4) { const k = weight ? weight(i >> 2) : 1; if (!k) continue; const y = lum(px[i], px[i + 1], px[i + 2]), dr = px[i] - y, db = px[i + 2] - y; n += k; l += k * y; l2 += k * y * y; r += k * dr; b += k * db; c += k * (dr * dr + db * db); }
    l /= n; r /= n; b /= n;
    return { l, r, b, spread: Math.sqrt(Math.max(1, l2 / n - l * l)), rich: Math.sqrt(Math.max(1, c / n - r * r - b * b)) };
  }
  // One colour, moved to the brightness, contrast and colour of the other photo.
  function toLook(r, g, b, { from, to, k, c }) {
    const y = lum(r, g, b), y1 = to.l + (y - from.l) * k, r1 = y1 + to.r + (r - y - from.r) * c, b1 = y1 + to.b + (b - y - from.b) * c;
    return [r1, (y1 - 0.2126 * r1 - 0.0722 * b1) / 0.7152, b1];
  }
  const fitted = (c, look, amount) => { const d = toLook(...c, look); return c.map((v, i) => clamp(v + (d[i] - v) * amount)); };
  function copyLook(from, to) {
    // Limits keep a very different photo from wrecking this one.
    const goal = { ...to, l: from.l + clamp(to.l - from.l, -45, 45) };
    return { from, to: goal, k: clamp(to.spread / from.spread, 0.7, 1.4), c: clamp(to.rich / from.rich, 0.5, 1.7) };
  }

  // Masks people make themselves. a and b are points in pixels: the tap, or the start and end of a drag.
  function partMask(px, w, h, tool, a, b) {
    const data = new Float32Array(w * h);
    let test;
    if (tool === 'circle') { const r = Math.max(2, Math.hypot(b.x - a.x, b.y - a.y)); test = (x, y) => 1 - smooth(0.6, 1, Math.hypot(x - a.x, y - a.y) / r); }
    else if (tool === 'line') { const dx = b.x - a.x, dy = b.y - a.y, n = Math.max(1, dx * dx + dy * dy); test = (x, y) => 1 - smooth(0, 1, ((x - a.x) * dx + (y - a.y) * dy) / n); }
    else if (tool === 'colour') {
      const sum = [0, 0, 0];
      let on = 0;
      for (let y = Math.max(0, (a.y | 0) - 2); y <= Math.min(h - 1, (a.y | 0) + 2); y++) for (let x = Math.max(0, (a.x | 0) - 2); x <= Math.min(w - 1, (a.x | 0) + 2); x++) { for (let c = 0; c < 3; c++) sum[c] += px[(y * w + x) * 4 + c]; on++; }
      const [r, g, bl] = sum.map((v) => v / on), l = lum(r, g, bl), rich = Math.hypot(r - l, bl - l), reach = 14 + rich * 0.35;
      // Compare the colour, and brightness only a little, so the shaded side of a red car still counts as red.
      test = (x, y, i) => { const m = lum(px[i], px[i + 1], px[i + 2]), k = rich > 12 ? clamp(l / Math.max(m, 20), 0.6, 1.8) : 1; return 1 - smooth(reach, reach * 2, Math.hypot((px[i] - m) * k - (r - l), (px[i + 2] - m) * k - (bl - l)) + Math.abs(m - l) * (rich > 12 ? 0.08 : 0.4)); };
    } else if (tool === 'bright') test = (x, y, i) => smooth(135, 200, lum(px[i], px[i + 1], px[i + 2]));
    else if (tool === 'dark') test = (x, y, i) => 1 - smooth(45, 110, lum(px[i], px[i + 1], px[i + 2]));
    for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) data[j] = test(x, y, j * 4);
    return { w, h, data };
  }

  // Put a new piece into a mask: 'add', 'take' away, or 'keep' only where both are.
  function joinMask(old, piece, how) {
    const data = old ? old.data.slice() : new Float32Array(piece.w * piece.h).fill(how === 'add' ? 0 : 1);
    for (let y = 0, j = 0; y < piece.h; y++) for (let x = 0; x < piece.w; x++, j++) { const v = piece.data[j]; data[j] = how === 'add' ? Math.max(data[j], v) : how === 'take' ? data[j] * (1 - v) : Math.min(data[j], v); }
    return { w: piece.w, h: piece.h, data };
  }

  // Change what is behind the subject: 'none' (see-through), 'colour', or 'picture' { w, h, data }.
  // A picture gets part of the subject's light and goes out of focus, as a real background would. soft and match are 0 to 100.
  function backdrop(px, w, h, mask, { back: kind, backColour, backSoft = 0, backMatch = 0 }, picture) {
    if (!kind || !mask || (kind === 'picture' && !picture)) return px;
    const plain = rgb(backColour || '#ffffff'), at = (x, y) => smooth(0.2, 0.8, maskAt(mask, w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0));
    const soft = kind === 'picture' ? outOfFocus(picture, backSoft) : null, look = soft && copyLook(lookOf(soft.data), lookOf(px, (j) => at(j % w, Math.floor(j / w))));
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const a = at(x, y);
      if (kind === 'none') { px[i + 3] *= a; continue; }
      if (a === 1) continue;
      const c = soft ? fitted(colourAt(soft, w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0, w / h), look, backMatch / 100) : plain;
      for (let k = 0; k < 3; k++) px[i + k] = c[k] + (px[i + k] - c[k]) * a;
    }
    return px;
  }
  // Kept, so that moving other sliders stays quick.
  const blurred = new WeakMap();
  function outOfFocus(picture, amount) {
    const r = Math.round((Math.max(picture.w, picture.h) * amount) / 5000);
    if (!r) return picture;
    if (blurred.get(picture)?.r !== r) blurred.set(picture, { r, w: picture.w, h: picture.h, data: blur(picture.data, picture.w, picture.h, r) });
    return blurred.get(picture);
  }

  // Everything that happens to the pixels of a photo, in order. The page uses it for the preview and worker.js for the full size.
  // done = pixels that render() already made.
  function develop({ px, w, h, p, extra, shape, cut, picture, done }) {
    const out = done ?? render(px, w, h, p, extra);
    return shape ? warp(backdrop(out, w, h, cut, shape, picture), w, h, shape) : out;
  }

  // Straighten leaning walls (vertical, horizontal) and bent lines (bend), all -100 to 100. Zooms so that no empty corner shows.
  function warp(px, w, h, { vertical = 0, horizontal = 0, bend = 0 }) {
    if (!vertical && !horizontal && !bend) return px;
    const out = new Uint8ClampedArray(px.length), kv = vertical / 250, kh = horizontal / 250, kb = bend / 400, shape = w / h;
    // From a place in the result (-1 to 1) to a place in the photo.
    const back = (x, y, z) => { x *= z; y *= z; const d = 1 + kv * y + kh * x, r2 = (x * x * shape * shape + y * y) / (1 + shape * shape), f = (1 + kb * r2) / d; return [x * f, y * f]; };
    let zoom = 1;
    const fits = (z) => { for (let i = 0; i <= 20; i++) { const t = i / 10 - 1; for (const [x, y] of [[t, -1], [t, 1], [-1, t], [1, t]]) { const [a, b] = back(x, y, z); if (Math.abs(a) > 1 || Math.abs(b) > 1) return false; } } return true; };
    while (zoom > 0.3 && !fits(zoom)) zoom -= 0.01;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const [a, b] = back((2 * x) / (w - 1) - 1, (2 * y) / (h - 1) - 1, zoom), sx = clamp(((a + 1) / 2) * (w - 1), 0, w - 1), sy = clamp(((b + 1) / 2) * (h - 1), 0, h - 1);
      const x0 = sx | 0, y0 = sy | 0, x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = sx - x0, fy = sy - y0;
      const p = (y0 * w + x0) * 4, q = (y0 * w + x1) * 4, s = (y1 * w + x0) * 4, t = (y1 * w + x1) * 4;
      for (let c = 0; c < 4; c++) out[i + c] = (px[p + c] * (1 - fx) + px[q + c] * fx) * (1 - fy) + (px[s + c] * (1 - fx) + px[t + c] * fx) * fy;
    }
    return out;
  }

  // Make a rough cut-out follow the real edges in the photo (a guided filter), so lighting a subject leaves no outline.
  // fine = 60 for rough masks; masks that are already detailed need a larger number, or small things melt away.
  function refineMask(px, w, h, mask, fine = 60) {
    const n = w * h, r = Math.max(2, Math.round(Math.max(w, h) / fine)), I = new Float32Array(n), m = new Float32Array(n);
    for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) {
      I[j] = lum(px[j * 4], px[j * 4 + 1], px[j * 4 + 2]) / 255;
      m[j] = maskAt(mask, w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0);
    }
    const mean = (a) => boxes(a, w, h, 1, 1, r), mI = mean(I.slice()), mM = mean(m.slice()), mII = mean(I.map((v) => v * v)), mIM = mean(I.map((v, j) => v * m[j]));
    const a = new Float32Array(n), b = new Float32Array(n);
    for (let j = 0; j < n; j++) { a[j] = (mIM[j] - mI[j] * mM[j]) / (mII[j] - mI[j] ** 2 + 0.001); b[j] = mM[j] - a[j] * mI[j]; }
    const mA = mean(a), mB = mean(b);
    return { w, h, data: I.map((v, j) => clamp(mA[j] * v + mB[j], 0, 1)) };
  }

  // The landscape model names 150 kinds of thing (ADE20K order). These are the ones that make up each area.
  const AREA_CLASSES = { sky: [2], plants: [4, 9, 17, 29, 66, 72], water: [21, 26, 60, 109, 113, 128], ground: [6, 11, 13, 46, 52, 54, 91, 94], mountain: [16, 34, 68], building: [0, 1, 25, 48, 61, 79, 84] };

  // Turn the model's scores (150 maps of n by n) into soft masks for the areas that are really there.
  // `sure` is how certain the model is inside the area: it is low for photos that are not landscapes at all.
  function areaMasks(scores, n) {
    const step = 2, side = n / step, total = side * side, groupOf = new Array(150).fill(AREAS.length), out = {};
    AREAS.forEach((a, g) => { for (const c of AREA_CLASSES[a]) groupOf[c] = g; });
    const best = Array.from({ length: AREAS.length + 1 }, () => new Float32Array(total).fill(-Infinity));
    for (let c = 0; c < 150; c++) {
      const to = best[groupOf[c]], from = c * n * n;
      for (let y = 0, j = 0; y < side; y++) for (let x = 0, i = from + y * step * n; x < side; x++, j++, i += step) if (scores[i] > to[j]) to[j] = scores[i];
    }
    AREAS.forEach((a, g) => {
      const data = new Float32Array(total);
      let share = 0, inside = 0, sure = 0;
      for (let j = 0; j < total; j++) {
        let rest = -Infinity;
        for (let k = 0; k < best.length; k++) if (k !== g && best[k][j] > rest) rest = best[k][j];
        const v = data[j] = 1 / (1 + Math.exp(rest - best[g][j]));
        share += v;
        if (v > 0.5) { inside++; sure += v; }
      }
      if (share / total > 0.03 && sure / inside > 0.8) out[a] = { w: side, h: side, data, share: share / total, sure: sure / inside };
    });
    return out;
  }

  // Red spots on skin, as a soft map. A spot must be redder than the skin around it, small and roundish.
  // Moles and scars are brown, dark or pale rather than red, so they are left alone: they belong to the person.
  function blemishes(px, w, h, skin, faceWidth) {
    const n = w * h, red = (a, i) => a[i] - (a[i + 1] + a[i + 2]) / 2, on = new Uint8Array(n), data = new Float32Array(n), spots = [];
    const near = blur(px, w, h, Math.max(1, Math.round((faceWidth * w) / 90))), wide = blur(px, w, h, Math.max(3, Math.round((faceWidth * w) / 14)));
    for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) {
      const i = j * 4;
      if (red(near, i) - red(wide, i) > 9 && lum(near[i], near[i + 1], near[i + 2]) > 50 && maskAt(skin, x / Math.max(1, w - 1), y / Math.max(1, h - 1)) > 0.9) on[j] = 1;
    }
    const limit = (faceWidth * w * 0.09) ** 2; // larger red areas are rosy cheeks, not spots
    for (let start = 0; start < n; start++) {
      if (on[start] !== 1) continue;
      const found = [start];
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      on[start] = 2;
      for (let q = 0; q < found.length; q++) {
        const j = found[q], x = j % w, y = (j / w) | 0;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) if (k >= 0 && k < n && on[k] === 1) { on[k] = 2; found.push(k); }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (found.length < 4 || found.length > limit || Math.max(bw, bh) > faceWidth * w * 0.05 || Math.max(bw, bh) > 2.5 * Math.min(bw, bh) || found.length < bw * bh * 0.4) continue;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.max(bw, bh) * 0.75 + 1;
      spots.push({ x: cx / w, y: cy / h, r: r / w });
      // A little larger than the spot, with a soft edge, as retouchers advise.
      for (let y = Math.max(0, Math.floor(cy - 2 * r)); y < Math.min(h, cy + 2 * r); y++) for (let x = Math.max(0, Math.floor(cx - 2 * r)); x < Math.min(w, cx + 2 * r); x++) {
        const j = y * w + x;
        data[j] = Math.max(data[j], clamp(1.6 - Math.hypot(x - cx, y - cy) / r, 0, 1));
      }
    }
    return { w, h, data, spots };
  }

  // 0 = crisp, 1 = blurred: how little a photo changes when it is blurred again. Only the sharpest tenth counts,
  // so a soft background does not make a sharp subject look out of focus.
  function softness(px, w, h) {
    const again = blur(px, w, h, 1), size = 16, blocks = [];
    for (let by = 0; by + size <= h; by += size) for (let bx = 0; bx + size <= w; bx += size) {
      let before = 0, after = 0;
      for (let y = by; y < by + size; y++) for (let x = bx + 1; x < bx + size; x++) {
        const i = (y * w + x) * 4;
        before += Math.abs(px[i + 1] - px[i - 3]); after += Math.abs(again[i + 1] - again[i - 3]);
      }
      if (before > size * size * 2) blocks.push(after / before);
    }
    if (blocks.length < 5) return 0;
    blocks.sort((a, b) => a - b);
    return blocks[Math.floor(blocks.length / 10)];
  }

  // Smooth grain: colour speckles fully, brightness only where the picture is flat.
  function denoise(out, w, h, amount) {
    const size = Math.max(w, h), wide = blur(out, w, h, Math.max(1, Math.round(size / 500))), limit = 14 + 22 * amount;
    for (let i = 0; i < out.length; i += 4) {
      const l = lum(out[i], out[i + 1], out[i + 2]), s = lum(wide[i], wide[i + 1], wide[i + 2]), d = Math.abs(l - s);
      const t = amount * Math.max(0, 1 - d / limit), nl = l + (s - l) * t, c = amount * Math.max(0, 1 - d / 60);
      for (let k = 0; k < 3; k++) { const own = out[i + k] - l, near = wide[i + k] - s; out[i + k] = nl + own + (near - own) * c; }
    }
  }

  function stats(px, w, h) {
    const hist = new Array(256).fill(0), sum = [0, 0, 0], top = [0, 0, 0];
    let n = 0, sat = 0, black = 0, white = 0, topN = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] === 0) continue;
      const r = px[i], g = px[i + 1], b = px[i + 2], max = Math.max(r, g, b);
      hist[Math.round(lum(r, g, b))]++;
      sum[0] += r; sum[1] += g; sum[2] += b;
      sat += max ? (max - Math.min(r, g, b)) / max : 0;
      if (max < 4) black++;
      if (Math.min(r, g, b) > 251) white++;
      if (w && i / 4 < w * Math.floor(h / 4)) { top[0] += r; top[1] += g; top[2] += b; topN++; }
      n++;
    }
    const pct = (q) => {
      let seen = 0;
      for (let v = 0; v < 256; v++) if ((seen += hist[v]) >= q * n) return v;
      return 255;
    };
    // Sharpness: how strongly the strongest edges change.
    const edges = [];
    if (w > 2 && h > 2) for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
      const at = (dx, dy) => { const i = ((y + dy) * w + x + dx) * 4; return lum(px[i], px[i + 1], px[i + 2]); };
      edges.push(Math.abs(4 * at(0, 0) - at(1, 0) - at(-1, 0) - at(0, 1) - at(0, -1)));
    }
    edges.sort((a, b) => a - b);
    return { n, mean: sum.map((s) => s / (n || 1)), sat: sat / (n || 1), black: black / (n || 1), white: white / (n || 1),
      sky: topN ? top.map((s) => s / topN) : [0, 0, 0], edge: edges.length ? edges[Math.floor(edges.length * 0.98)] : 0,
      low: pct(0.01), q1: pct(0.25), mid: pct(0.5), q3: pct(0.75), high: pct(0.99) };
  }

  // Largest crop (same shape as the photo) that puts the subject on a third line without cutting it.
  function thirdsCrop(box) {
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    if (Math.abs(cx - 0.5) > 0.1) return null; // already off centre
    for (let step = 19; step >= 14; step--) {
      const s = step / 20;
      const x = cx - s / 3, y = clamp(cy - s / 2, 0, 1 - s);
      if (x >= 0 && x + s <= 1 && box.x >= x && box.x + box.w <= x + s && box.y >= y && box.y + box.h <= y + s)
        return { x, y, w: s, h: s };
    }
    return null;
  }

  // Objects are { label, score, x, y, w, h } as fractions of the photo.
  function distractions(objects) {
    if (objects.length < 2) return [];
    const weight = (o) => o.w * o.h * o.score;
    const main = objects.reduce((a, b) => (weight(b) > weight(a) ? b : a));
    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    return objects.filter((o) => o !== main && !overlaps(o, main) && o.w * o.h < Math.min(0.08, main.w * main.h / 3));
  }

  // Returns { title, why, how, set?, auto?, crop?, remove? }. `auto` ones are applied when the photo opens.
  function suggest(px, w, h, mask, objects = []) {
    const s = stats(px, w, h), out = [];
    if (!s.n) return out;
    const add = (title, why, how, extra) => out.push({ title, why, how, ...extra });
    const range = s.high - s.low;
    let lo = 0, hi = 255;
    if (range > 30 && (s.low > 12 || s.high < 243)) {
      // Stretch only 70% of the way: a full stretch turns soft or misty photos harsh.
      lo = Math.round(s.low * 0.7); hi = Math.round(255 - (255 - s.high) * 0.7);
      add('Fix the haze', 'The darkest parts look grey or the brightest parts look dull.',
        `Levels: black input ${lo}, white input ${hi}.`, { set: { black: lo, white: hi }, auto: true });
    }
    const mid = clamp(((s.mid - lo) * 255) / (hi - lo)) / 255;
    if (range > 30 && mid > 0.02 && mid < 0.98 && (mid < 0.36 || mid > 0.66)) {
      const gamma = +clamp(Math.log(mid) / Math.log(mid < 0.5 ? 0.45 : 0.55), 0.65, 1.6).toFixed(2);
      add(mid < 0.5 ? 'Brighten the photo' : 'Darken the photo', mid < 0.5 ? 'Most of it is dark, so detail gets lost.' : 'Most of it is very light and looks washed out.',
        `Levels: middle input ${gamma}.`, { set: { gamma }, auto: true });
    }
    if (s.white > 0.02) add('Recover bright areas', 'Some areas are pure white and have lost detail.', 'Camera Raw: Highlights -40.', { set: { highlights: -40 }, auto: true });
    if (s.black > 0.04) add('Open up the shadows', 'Some areas are pure black.', 'Camera Raw: Shadows +35.', { set: { shadows: 35 }, auto: true });
    const [r, g, b] = s.mean, grey = (r + g + b) / 3;
    if (grey > 10 && Math.max(...s.mean.map((m) => Math.abs(m / grey - 1))) > 0.1) {
      const temp = Math.round(clamp(((b - r) / grey) * 60, -40, 40)), tint = Math.round(clamp((((r + b) / 2 - g) / grey) * 60, -30, 30));
      add('Correct the colour tint', 'The whole photo leans to one colour. Skip this for sunsets or other intended colour.',
        `Camera Raw: Temperature ${temp}, Tint ${-tint}.`, { set: { temp, tint }, auto: true });
    }
    if (((s.q3 - s.q1) * 255) / (hi - lo) < 70 && range > 30) add('Add contrast', 'Light and dark areas are close together.', 'Curves: a gentle S shape.', { set: { contrast: 35 }, auto: true });
    if (s.sat > 0.04 && s.sat < 0.25) add('Richer colours', 'The colours are muted.', 'Vibrance +35.', { set: { vibrance: 35 }, auto: true });
    if (s.edge > 2 && s.edge < 25) add('Sharpen', 'Edges look soft. Sharpening cannot rescue a badly blurred photo.', 'Filter > Sharpen > Unsharp Mask: amount 60%, radius 1.', { set: { sharpen: 40 } });

    if (mask) {
      let on = 0, inL = 0, outL = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const m = maskAt(mask, x / Math.max(1, w - 1), y / Math.max(1, h - 1)), l = lum(px[i], px[i + 1], px[i + 2]);
        on += m; inL += m * l; outL += (1 - m) * l;
      }
      const share = on / (w * h);
      if (share > 0.02 && share < 0.8) {
        add('Blur the background', 'It makes the subject stand out, like a portrait lens.', 'Select > Subject, invert, then Filter > Blur > Gaussian Blur.', { set: { backgroundBlur: 45 } });
        if (inL / on < outL / (w * h - on) - 15) add('Light up the subject', 'The subject is darker than what is behind it.', 'Select > Subject, then a Curves layer pulled up.', { set: { subjectLight: 30 } });
        else add('Quieten the background', 'A slightly darker background leads the eye to the subject.', 'Select > Subject, invert, then Exposure -0.3.', { set: { backgroundLight: -25 } });
        add('Add a vignette', 'Darker corners keep the eye in the middle.', 'Camera Raw > Effects > Vignetting -25.', { set: { vignette: 30 } });
      }
    }
    if (noiseLevel(px, w, h) > 7) add('Reduce grain', 'Flat areas look speckled.', 'Camera Raw: Noise Reduction, Luminance 30.', { set: { noise: 50 } });
    if (s.q3 - s.q1 < 50 && s.low > 40) add('Cut through the haze', 'The photo looks misty. Keep it if the mist is the mood.', 'Camera Raw: Dehaze +30.', { set: { dehaze: 35 } });
    const angle = tilt(px, w, h);
    if (angle) add('Straighten the photo', `A strong line is off level by about ${Math.abs(angle)} degrees.`, 'Crop tool > Straighten, drag along the line.', { straighten: angle });
    if (objects.some((o) => o.label === 'person')) add('Soften skin', 'Evens out skin while keeping eyes and hair sharp.', 'Frequency separation, or Neural Filters > Skin Smoothing at low strength.', { set: { skin: 40 } });
    const open = skyMask(px, w, h);
    if (open.share > 0.15 && s.sky.reduce((a, b) => a + b, 0) / 3 > 190) add('Replace the flat sky', 'A white or pale sky adds nothing. A soft blue gradient does.', 'Edit > Sky Replacement.', { set: { newSky: 80 } });
    const [sr, , sb] = s.sky;
    if (sb > 120 && sb > sr + 20) add('Deepen the sky', 'A soft gradient from the top adds depth.', 'Gradient Filter from the top, Exposure -0.5.', { set: { sky: 45 } });
    add('Cinematic colour grade', 'Cool shadows and warm highlights. This is taste, not a fix.', 'Gradient Map from #1f3a5f to #ffd9a0, Soft Light, 40%.', { set: { grade: 40 } });

    if (objects.length) {
      const main = objects.reduce((a, c) => (c.w * c.h * c.score > a.w * a.h * a.score ? c : a));
      const crop = thirdsCrop(main);
      if (crop) add('Crop to the rule of thirds', `The ${main.label} sits dead centre. Off centre often looks more natural.`, 'Crop tool with the thirds overlay.', { crop });
    }
    // Several people in the background would give a row of identical buttons, so say where each is and offer the three largest.
    const spot = (o) => { const x = o.x + o.w / 2; return x < 0.36 ? 'on the left' : x > 0.64 ? 'on the right' : 'in the middle'; }, offered = new Set();
    for (const o of distractions(objects).sort((a, b) => b.w * b.h - a.w * a.h)) {
      const title = `Remove the ${o.label} ${spot(o)}?`;
      if (offered.has(title) || offered.size === 3) continue;
      offered.add(title);
      add(title, 'It is small, away from the main subject and may distract. Keep it if it matters.', 'Lasso around it, then Edit > Content-Aware Fill.', { remove: o });
    }
    return out;
  }

  // Background gradients built from the photo's most common colourful tone.
  function gradients(px) {
    const bins = new Map();
    for (let i = 0; i < px.length; i += 16) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (px[i + 3] === 0 || Math.max(r, g, b) - Math.min(r, g, b) < 30) continue;
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const bin = bins.get(k) || [0, 0, 0, 0];
      bin[0]++; bin[1] += r; bin[2] += g; bin[3] += b;
      bins.set(k, bin);
    }
    const top = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
    if (!top) return [];
    const base = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
    const mix = (c, to, t) => c.map((v) => v + (to - v) * t);
    const [r, g, b] = base, opposite = base.map((v) => Math.max(r, g, b) + Math.min(r, g, b) - v);
    return [
      { name: 'Calm (one colour, light to dark)', from: hex(mix(base, 255, 0.6)), to: hex(mix(base, 0, 0.4)) },
      { name: 'Bold (opposite colours)', from: hex(base), to: hex(opposite) },
    ];
  }

  const api = { AREAS, AREA_SLIDERS, areaMasks, partMask, joinMask, backdrop, develop, warp, lookOf, copyLook, toneCurve, turnHue, defaults, horizon, refineMask, blemishes, softness, whiteBalance, maskAt, blur, isSkin, lum, render, stats, suggest, gradients, distractions, thirdsCrop, skyMask, tilt, noiseLevel, HUES };
  if (typeof module !== 'undefined') module.exports = api; else root.Coach = api;
})(this);
