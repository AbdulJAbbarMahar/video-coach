// Decides what a photo needs. Pure logic: measures the photo, writes several edit plans, and checks results for over-editing.
// The reasons behind the rules, with sources, are in GUIDE.md.
(function (root) {
  const C = typeof module !== 'undefined' ? require('./coach.js') : root.Coach;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), { lum } = C;

  // Per kind of photo. mid: comfortable range for the middle brightness. wb: how far to neutralise the light's colour.
  const SCENES = {
    portrait: { label: 'portrait', mid: [80, 150], wb: 0.8, finish: { vibrance: 8, vignette: 12, backgroundLight: -8, sharpen: 12 }, style: { grade: 22, vignette: 20, backgroundBlur: 20 } },
    group: { label: 'group photo', mid: [90, 155], wb: 0.8, finish: { vibrance: 10, clarity: 6, sharpen: 12 }, style: { grade: 15, vignette: 15 } },
    landscape: { label: 'landscape', mid: [85, 145], wb: 0.6, finish: { clarity: 16, vibrance: 14, sky: 12, sharpen: 18 }, style: { clarity: 24, vibrance: 22, sky: 25, grade: 15 } },
    sunset: { label: 'sunset', mid: [60, 130], wb: 0, finish: { clarity: 8, vibrance: 14, sharpen: 12 }, style: { vibrance: 22, grade: 20, vignette: 15 } },
    night: { label: 'night photo', mid: [18, 75], wb: 0.35, finish: { clarity: 12, vibrance: 10 }, style: { grade: 25, clarity: 18, vignette: 15 } },
    snow: { label: 'snow scene', mid: [130, 200], wb: 0.85, finish: { clarity: 14, vibrance: 10, sharpen: 15 }, style: { clarity: 20, vibrance: 18 } },
    water: { label: 'water scene', mid: [90, 155], wb: 0.6, finish: { clarity: 12, vibrance: 14, sharpen: 15 }, style: { vibrance: 22, sky: 20, grade: 15 } },
    forest: { label: 'nature photo', mid: [75, 135], wb: 0.5, finish: { clarity: 12, vibrance: 10, sharpen: 15 }, style: { clarity: 18, grade: 20, vignette: 15 } },
    city: { label: 'city photo', mid: [85, 145], wb: 0.7, finish: { clarity: 16, vibrance: 10, sharpen: 18 }, style: { clarity: 24, grade: 25, vignette: 12 } },
    interior: { label: 'room', mid: [110, 175], wb: 0.9, finish: { clarity: 10, vibrance: 8, sharpen: 15 }, style: { vibrance: 14, temp: 5 } },
    food: { label: 'food photo', mid: [95, 165], wb: 0.8, finish: { clarity: 12, vibrance: 14, sharpen: 15 }, style: { clarity: 18, vibrance: 20, temp: 6, vignette: 12 } },
    product: { label: 'product photo', mid: [120, 215], wb: 0.95, finish: { clarity: 8, sharpen: 18 }, style: { clarity: 14, vibrance: 10 } },
    animal: { label: 'animal photo', mid: [70, 145], wb: 0.7, finish: { clarity: 10, texture: 10, vibrance: 8, vignette: 10, sharpen: 15 }, style: { vignette: 20, grade: 15, backgroundLight: -12 } },
    flower: { label: 'flower photo', mid: [80, 150], wb: 0.5, finish: { clarity: 6, vibrance: 8, vignette: 10, sharpen: 12 }, style: { vibrance: 15, vignette: 18, backgroundLight: -12 } },
    vehicle: { label: 'vehicle photo', mid: [75, 145], wb: 0.7, finish: { clarity: 16, vibrance: 10, sharpen: 18 }, style: { clarity: 24, grade: 25, vignette: 18 } },
    document: { label: 'document', mid: [175, 245], wb: 1, finish: { sharpen: 25 }, style: { contrast: 25 } },
    other: { label: 'photo', mid: [80, 150], wb: 0.6, finish: { clarity: 10, vibrance: 10, sharpen: 12 }, style: { grade: 18, vibrance: 15 } },
  };

  // The colour of the light, measured three ways (bright areas, all areas, edges). A real tint shows up in all of them;
  // a red shirt or green field does not, so disagreement lowers the confidence. `sky` is left out if given.
  function lightColour(px, w, h, sky) {
    const sums = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], P = 6;
    for (let y = 0; y < h - 1; y += 2) for (let x = 0; x < w - 1; x += 2) {
      const i = (y * w + x) * 4, max = Math.max(px[i], px[i + 1], px[i + 2]), min = Math.min(px[i], px[i + 1], px[i + 2]);
      if (px[i + 3] === 0 || max > 250 || max < 12 || (sky && C.maskAt(sky, x / (w - 1), y / (h - 1)) > 0.3)) continue;
      for (let c = 0; c < 3; c++) {
        const v = px[i + c] / 255;
        sums[0][c] += v ** P;
        if (max - min < 0.35 * max) sums[1][c] += v; // nearly grey things show the light best
        sums[2][c] += (Math.abs(px[i + 4 + c] - px[i + c]) / 255) ** P + (Math.abs(px[i + w * 4 + c] - px[i + c]) / 255) ** P;
      }
    }
    const found = sums.map((s, k) => s.map((v) => (k === 1 ? v : v ** (1 / P)))).filter((s) => Math.min(...s) > 0)
      .map(([r, g, b]) => [Math.log(r / g), Math.log(b / g)]);
    if (!found.length) return { rg: 0, bg: 0, sure: 0 };
    const rg = found.reduce((a, f) => a + f[0], 0) / found.length, bg = found.reduce((a, f) => a + f[1], 0) / found.length;
    const size = Math.hypot(rg, bg), spread = Math.max(...found.map((f) => Math.hypot(f[0] - rg, f[1] - bg)));
    return { rg, bg, sure: size > 0.03 ? clamp(1.25 - spread / size, 0, 1) : 0 };
  }

  // The photo as if its average colour were grey.
  function greyLight(px) {
    const s = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) s[c] += px[i + c];
    const grey = (s[0] + s[1] + s[2]) / 3;
    return px.map((v, i) => (i % 4 === 3 ? v : v * Math.min(3, grey / (s[i % 4] || 1))));
  }

  // A blue sky is not blue light. If the tint is mostly gone without the sky, it was only the sky.
  function lightWithSky(px, w, h, sky) {
    const all = lightColour(px, w, h), rest = sky && lightColour(px, w, h, sky);
    return rest && Math.hypot(rest.rg, rest.bg) < Math.hypot(all.rg, all.bg) / 2 ? rest : all;
  }

  // Slider positions that cancel a colour of light.
  function balance(rg, bg) {
    const t = Math.tanh((bg - rg) / 2), n = (1 + t) / Math.exp(-rg) - 1;
    return { temp: Math.round(clamp(t * 200, -100, 100)), tint: Math.round(clamp(n * 200, -60, 60)) };
  }

  // Where a colour sits against the skin-tone line of a vectorscope, in degrees (0 = on the line, plus = too red or pink).
  // Skin of every depth sits near this line, so only the hue is checked, never how light or dark the skin is.
  function skinHue([r, g, b]) {
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    return 123 - (Math.atan2(0.877 * (r - y), 0.492 * (b - y)) * 180) / Math.PI;
  }

  // Average skin colour, only from real faces. Guessing skin by colour alone mistakes wood, sand and sunlight for it.
  function averageSkin(px, w, h, face) {
    if (!face) return null;
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, max = Math.max(px[i], px[i + 1], px[i + 2]);
      if (max > 250 || max < 40 || C.maskAt(face.skin, x / Math.max(1, w - 1), y / Math.max(1, h - 1)) < 0.5) continue;
      for (let c = 0; c < 3; c++) sum[c] += px[i + c];
      n++;
    }
    return n > 30 ? sum.map((v) => v / n) : null;
  }

  // Average colour of each landscape area: { share, light, sat, blue }.
  function areaFacts(px, w, h, areas) {
    return Object.fromEntries(Object.entries(areas).map(([name, m]) => {
      const sum = [0, 0, 0];
      let on = 0, white = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const k = C.maskAt(m, w > 1 ? x / (w - 1) : 0, h > 1 ? y / (h - 1) : 0);
        if (k < 0.5) continue;
        for (let c = 0; c < 3; c++) sum[c] += px[i + c];
        if (Math.min(px[i], px[i + 1], px[i + 2]) > 247) white++;
        on++;
      }
      const [r, g, b] = sum.map((v) => v / (on || 1)), max = Math.max(r, g, b, 1);
      return [name, { share: on / (w * h), light: lum(r, g, b), sat: (max - Math.min(r, g, b)) / max, blue: b > r * 1.05, white: white / (on || 1) }];
    }));
  }

  // Is a good part of the eyes glowing red? Brown eyes and red lids are far less red than that.
  function redEyes(px, w, h, face) {
    if (!face?.eyes) return false;
    let red = 0, all = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const m = C.maskAt(face.eyes, x / Math.max(1, w - 1), y / Math.max(1, h - 1));
      if (m) { all += m; if (px[i] > 90 && px[i] > 2 * Math.max(px[i + 1], px[i + 2])) red += m; }
    }
    return red > 0.12 * all;
  }

  // Everything the plans need to know. scene = { kind, mask, face, faces, objects }.
  function measure(px, w, h, scene = {}) {
    const s = C.stats(px, w, h), areas = outdoorAreas(scene.kind, scene.areas ?? {});
    // Something against the sky (a mast, a kite) is not a product on a backdrop: keep the sky a sky.
    const kind = SCENES[scene.kind] && !(scene.kind === 'product' && areas.sky) ? scene.kind : 'other';
    let vivid = 0, blue = 0, bluish = 0, inside = 0, inL = 0, outL = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const max = Math.max(px[i], px[i + 1], px[i + 2]), min = Math.min(px[i], px[i + 1], px[i + 2]);
      if (max > 60 && (max - min) / max > 0.85) vivid++;
      if (max > 60 && px[i + 2] === max && max - min > 0.12 * max) { if (max - min > 0.35 * max) blue++; else bluish++; } // a blue thing, or only a bluish glint
      if (scene.mask) {
        const m = C.maskAt(scene.mask, x / Math.max(1, w - 1), y / Math.max(1, h - 1)), l = lum(px[i], px[i + 1], px[i + 2]);
        inside += m; inL += m * l; outL += (1 - m) * l;
      }
    }
    const total = w * h, share = inside / total;
    return { ...s, kind, areas: areaFacts(px, w, h, areas), vivid: vivid / total, blue: blue / total, bluish: bluish / total, mono: s.sat < 0.035, light: lightWithSky(px, w, h, areas.sky), noise: C.noiseLevel(px, w, h),
      skin: averageSkin(px, w, h, scene.face), redEye: redEyes(px, w, h, scene.face), subject: share > 0.02 && share < 0.85 ? { share, light: inL / inside, around: outL / (total - inside) } : null };
  }

  const add = (p, extra, k = 1) => { for (const [key, v] of Object.entries(extra)) p[key] = Math.round((p[key] || 0) + v * k); };

  // Slight tints are usually mood and are left alone. Strong ones, and ones every measurement agrees on, are corrected.
  // A night sky really is blue, so where colour is part of the scene (low wb) strong blue is not treated as a fault.
  function tintRepair({ rg, bg, sure }, wb) {
    const size = Math.hypot(rg, bg);
    return wb && Math.max(wb * sure * clamp((size - 0.06) / 0.12, 0, 1), wb < 0.4 && bg > 0 ? 0 : clamp((size - 0.2) / 0.25, 0, 0.85));
  }

  // Shared repairs every plan starts from. Each reason is [what, why, the sliders it moved].
  function repairs(f) {
    const rule = SCENES[f.kind], p = C.defaults(), why = [], colour = [];
    let left = 0;
    if (!f.mono) {
      const { rg, bg } = f.light, k = tintRepair(f.light, rule.wb);
      left = Math.hypot(rg, bg) * (1 - k);
      if (k > 0.05) {
        Object.assign(p, balance(rg * k, bg * k));
        if (Math.abs(p.temp) + Math.abs(p.tint) > 5) colour.push(`Everything had a ${tintName(rg, bg)} tint, so whites did not look white.`);
      }
    }
    if (f.skin && !f.mono && f.kind !== 'sunset' && f.kind !== 'night') {
      const hue = (t, n) => { const g = C.whiteBalance(p.temp + t, p.tint + n); return skinHue(f.skin.map((v, c) => v * g[c])); };
      // Some skin is naturally rosy, so skin may only choose a balance that keeps the rest of the photo about as neutral as it was.
      const cast = (t, n) => { const [r, g, b] = C.whiteBalance(p.temp + t, p.tint + n); return Math.hypot(f.light.rg + Math.log(r / g), f.light.bg + Math.log(b / g)); };
      const off = hue(0, 0), most = Math.max(cast(0, 0), 0.04);
      if (Math.abs(off) > 14) {
        let best = [Math.abs(off), 0, 0];
        for (let t = -24; t <= 24; t += 4) for (let n = -12; n <= 12; n += 4) {
          if (cast(t, n) > most) continue;
          const cost = Math.max(0, Math.abs(hue(t, n)) - 10) + (Math.abs(t) + Math.abs(n)) * 0.15;
          if (cost < best[0]) best = [cost, t, n];
        }
        p.temp += best[1]; p.tint += best[2];
        if (best[1] || best[2]) colour.push(`Skin was leaning ${off > 0 ? 'pink' : 'yellow-green'}. Its natural hue is nearly the same for everyone, whatever the skin depth.`);
      }
    }
    // Orange lamps leave skin on its natural hue but far too strong. Deep skin can be this strong too, so the whole photo
    // has to be warm as well before anything is cooled.
    if (f.skin && !f.mono && f.kind !== 'sunset' && f.light.rg > 0.02 && f.light.bg < -0.08) {
      const strength = (t) => { const g = C.whiteBalance(t, p.tint), [r, , b] = f.skin.map((v, c) => v * g[c]); return 1 - b / r; }, from = p.temp;
      while (strength(p.temp) > 0.6 && p.temp > from - 24) p.temp -= 2;
      if (p.temp < from) colour.push('Orange lamps were turning skin orange.');
    }
    if (colour.length) why.push(['Corrected the colour of the light', colour.join(' '), ['temp', 'tint']]);
    // Warming every food photo was tried and moved good ones away from the professional version, so only glints are touched.
    if (f.kind === 'food' && !f.mono && f.bluish > 0.02 && f.blue < Math.min(0.08, f.bluish)) {
      p.hsl = { aqua: [0, -60, 0], blue: [0, -60, 0] };
      why.push(['Calmed blue glints', 'Blue reflections make food look cold.', ['hsl']]);
    }
    if (f.noise > 5) {
      p.noise = Math.round(clamp((f.noise - 3) * 7, 15, 65));
      why.push(['Cleaned up grain', 'Flat areas were speckled, usually from low light.', ['noise']]);
    }
    return { p, why, rule, left };
  }

  function tintName(rg, bg) {
    if (rg > 0.03 && bg < -0.03) return bg < -2.2 * rg ? 'yellow' : 'orange';
    if (rg < -0.03 && bg > 0.03) return 'blue';
    if (rg < -0.03 && bg < -0.03) return 'green';
    return rg + bg > 0 ? 'pink' : 'green';
  }

  // A product already on a clean white background is lit correctly. A black product there has to stay black.
  const onWhite = (rule, s) => rule === SCENES.product && s.white > 0.15;

  // Set black point, white point and middle brightness from what is really in the photo (s = measured after colour repair).
  function tone(p, s, rule, strength = 1) {
    const why = [];
    if (s.high - s.low < 25) return why;
    const lo = Math.round(clamp(s.low - 6, 0, 70) * 0.85 * strength), hi = Math.round(255 - clamp(249 - s.high, 0, 150) * 0.85 * strength);
    if (lo > 5 || hi < 245) { p.black = lo; p.white = hi; why.push(['Removed the grey veil', 'Nothing was properly dark or properly bright, which looks hazy and flat.', ['black', 'white']]); }
    const mid = clamp(((s.mid - p.black) / (p.white - p.black)) * 255, 3, 252), target = onWhite(rule, s) ? mid : clamp(mid, rule.mid[0], rule.mid[1]);
    if (Math.abs(target - mid) > 6) {
      // Go most of the way, not all of it: a dark, moody photo should stay a little dark.
      // With properly bright areas in it the photo was exposed well, so its dark parts are dark things and should stay so.
      const goal = Math.min(mid + (target - mid) * 0.75 * strength, s.high > 200 ? Math.max(mid * 2.5, 12) : 255);
      p.gamma = +clamp(Math.log(mid / 255) / Math.log(goal / 255), 0.6, 2.2).toFixed(2);
      why.push(mid < target ? ['Brightened it', `It was darker than a ${rule.label} should be.`, ['gamma']] : ['Brought the brightness down', 'It was washed out.', ['gamma']]);
    }
    const spread = ((s.q3 - s.q1) / (p.white - p.black)) * 255;
    if (spread < 75) { p.contrast = Math.round(clamp((75 - spread) * 0.7, 0, 35) * strength); if (p.contrast > 8) why.push(['Added contrast', 'Light and dark areas were too close together.', ['contrast']]); }
    if (s.white > 0.015 && rule.label !== 'product photo' && rule.label !== 'document') { p.highlights = -Math.round(clamp(s.white * 600, 10, 30) * strength); why.push(['Calmed the bright spots', 'Some areas were almost pure white.', ['highlights']]); }
    if (s.black > 0.05 && rule.label !== 'night photo') { p.shadows = Math.round(clamp(s.black * 200, 10, 30) * strength); why.push(['Opened the shadows', 'Some areas were almost pure black.', ['shadows']]); }
    return why;
  }

  function subjectSteps(p, f, scene) {
    const why = [];
    if (f.subject && f.subject.light < f.subject.around - 25 && f.subject.light < 105 && f.kind !== 'sunset' && !onWhite(SCENES[f.kind], f)) {
      p.subjectLight = Math.round(clamp((f.subject.around - f.subject.light) * 0.35, 8, 28));
      why.push(['Lit the subject', 'The subject was darker than what is behind it. Eyes go to the brightest part first.', ['subjectLight']]);
    }
    if (scene.face) {
      p.skin = 28; p.eyes = 25; p.teeth = 45; p.underEye = 22; p.spots = 100; p.even = 25;
      why.push(['Retouched the face gently', 'Evened the skin but kept its texture, brightened the eyes, took yellow out of teeth, softened shadows under the eyes. Calmed blotchy patches. Red spots are healed; moles and scars stay.', ['skin', 'eyes', 'teeth', 'underEye', 'spots', 'even']]);
      if (f.redEye) { p.redEye = 100; why.push(['Fixed red eyes', 'The flash was reflected by the back of the eye.', ['redEye']]); }
    }
    return why;
  }

  // The model that finds landscape areas makes things up on photos that are not outdoors. So areas count in outdoor scenes,
  // and in photos that may be outdoors (a car, a dog, an object against the sky) only when there is clearly a sky.
  const OUTDOOR = ['landscape', 'sunset', 'snow', 'water', 'forest', 'city'], MAYBE = ['product', 'vehicle', 'animal', 'group', 'portrait', 'flower', 'other'];
  function outdoorAreas(kind, areas) {
    return OUTDOOR.includes(kind) || (MAYBE.includes(kind) && areas.sky?.sure > 0.95 && areas.sky.share > 0.08) ? areas : {};
  }

  // Edit the parts of a landscape on their own, the way professionals use masks.
  // k = strength of the version, colour = false when colours must be left alone.
  function areaSteps(p, f, k, colour) {
    const why = [], { sky, plants, water, mountain, building } = f.areas;
    const step = (area, sliders, title, text) => {
      const keys = Object.entries(sliders).filter(([s, v]) => Math.abs(v * k) >= 1 && (colour || s !== 'Colour')).map(([s, v]) => { p[area + s] = Math.round(v * k); return area + s; });
      if (keys.length) why.push([title, text, keys]);
    };
    if (sky?.share > 0.05 && sky.white < 0.5) {
      const deeper = -clamp((sky.light - 130) * 0.2, 0, 20);
      if (f.kind === 'sunset') step('sky', { Colour: 20, Light: -6, Clarity: 14 }, 'Enriched the sky', 'The sky is the point of a sunset, so only the sky got more colour and depth.');
      else if (sky.blue && sky.sat > 0.08) step('sky', { Colour: clamp((0.6 - sky.sat) * 100, 0, 40), Light: deeper, Clarity: 14 }, 'Deepened the sky', 'A sky mask, so trees, hills and buildings against it did not change.');
      else step('sky', { Light: deeper / 2, Clarity: 32 }, 'Brought out the clouds', 'The sky was flat and pale. Only the sky was changed.');
    }
    if (plants?.share > 0.05) step('plants', { Colour: clamp((0.55 - plants.sat) * 80, 0, 25), Light: clamp((85 - plants.light) * 0.4, 0, 18) }, 'Freshened the plants', 'Trees and grass looked dull or dark. Only they were changed.');
    if (water?.share > 0.05) step('water', { Colour: clamp((0.55 - water.sat) * 70, 0, 25), Clarity: 14 }, 'Brought out the water', 'More colour and sparkle in the water only.');
    if (mountain?.share > 0.03) step('mountain', { Clarity: 24, Light: -4 }, 'Added detail to the mountains', 'Far hills look flat and hazy, so they got more local contrast and are slightly darker.');
    if (building?.share > 0.08) step('building', { Clarity: 14 }, 'Sharpened the buildings', 'Walls and stone can take more texture than sky or plants.');
    return why;
  }

  // Several complete edits to choose from. `expert` is the learned colour table for this photo, or null.
  function plans(px, w, h, scene, f, expert) {
    const { p: base, why, rule, left } = repairs(f), out = [];
    const after = (p) => C.stats(C.render(px, w, h, p, { mask: scene.mask, expert, face: scene.face, areas: scene.areas }), w, h);
    // Very strong colour means the photo is finished already or close to it, so it gets no extra colour.
    // A night photo does not need a pure white, so it gets half the push.
    // Black and white photos get no colour work, and boosting colour would only strengthen a tint that is still there.
    const colourless = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !['vibrance', 'grade', 'temp'].includes(k)));
    const rich = f.vivid > 0.15, finish = f.mono || rich || left > 0.15 ? colourless(rule.finish) : rule.finish;
    const make = (name, about, learned, polish, toneStrength, style) => {
      const p = { ...base }, reasons = [...why];
      if (learned && expert && !f.mono) {
        p.expert = learned;
        reasons.push(['Applied learned professional colour', 'A model trained on 5,000 photos retouched by an expert chose colour and brightness for this photo.', ['expert']]);
      }
      reasons.push(...tone(p, after(p), rule, toneStrength * (f.kind === 'night' ? 0.5 : 1)), ...subjectSteps(p, f, scene));
      const extras = { ...finish };
      for (const k in extras) extras[k] *= polish;
      // Clearing a thick veil already adds a lot of contrast. Full clarity and sharpening on top of it looks harsh.
      if (p.white - p.black < 200) for (const k of ['clarity', 'texture', 'sharpen']) if (extras[k]) extras[k] *= 0.4;
      if (style) add(extras, f.mono ? colourless(rule.style) : rule.style);
      if (!scene.mask) delete extras.backgroundBlur;
      add(p, extras);
      reasons.push(...areaSteps(p, f, style ? 1.4 : polish, !(f.mono || rich || left > 0.15)));
      reasons.push(['Finishing touches: ' + rule.label, 'Local contrast, gentle colour and sharpening, in amounts that suit this kind of photo.', Object.keys(extras)]);
      out.push({ name, about, p, why: reasons });
    };
    make('Natural', 'Repaired and lightly finished. Still looks like a photo.', 0, 1, 1);
    make('Professional', 'Colour learned from a professional retoucher.', 100, 0.6, 0.5);
    make('Styled', 'A stronger mood, good for social media.', 40, 1, 1, true);
    out.unshift({ ...out[0], name: 'Gentle', about: 'Small touches for a photo that is already good.', p: soften(out[0].p, 0.4) });
    return out;
  }

  // Compare a result with the original. Each test is something the guides name as a sign of over-editing.
  function check(f, s, rule = SCENES[f.kind]) {
    const tests = [
      ['Bright areas keep their detail', Math.max(0, s.white - Math.max(0.01, f.white * 1.2)) * 12],
      ['Dark areas keep their detail', Math.max(0, s.black - Math.max(0.03, f.black * 1.3)) * 5],
      ['Colours look real, not overcooked', Math.max(0, s.vivid - Math.max(0.03, f.vivid * 1.25)) * 4 + Math.max(0, s.sat - Math.max(0.42, f.sat * 1.35)) * 2],
      ['Brightness suits the photo', onWhite(rule, f) ? 0 : Math.max(0, rule.mid[0] * 0.75 - s.mid, s.mid - Math.min(250, rule.mid[1] * 1.25)) / 100],
      ['Contrast is comfortable', Math.max(0, s.q3 - s.q1 - Math.max(150, (f.q3 - f.q1) * 1.35)) / 120],
      ['Grain is under control', Math.max(0, s.noise - Math.max(9, f.noise * 1.5)) / 30],
    ];
    if (s.skin && !f.mono) tests.push(['Skin looks natural', f.kind === 'sunset' || f.kind === 'night' ? 0 : Math.max(0, Math.abs(skinHue(s.skin)) - 16) / 40]);
    return { tests: tests.map(([name, cost]) => ({ name, ok: cost < 0.05 })), cost: tests.reduce((a, [, c]) => a + c, 0),
      tint: tintLeft(f, s) };
  }

  // Name of a coloured light that is still clearly there, or null. At night, at sunset and among plants the colours belong to the scene.
  function tintLeft(f, s) {
    if (f.mono || f.kind === 'sunset') return null;
    if (s.skin && s.light.bg < -0.06 && 1 - s.skin[2] / s.skin[0] > 0.63) return 'orange';
    return SCENES[f.kind].wb >= 0.6 && s.light.sure > 0.5 && Math.hypot(s.light.rg, s.light.bg) > 0.15 ? tintName(s.light.rg, s.light.bg) : null;
  }

  const KEEP = ['temp', 'tint', 'noise', 'skin', 'eyes', 'teeth', 'underEye', 'spots', 'even', 'shine', 'redEye']; // repairs, not style
  // Pull every slider part of the way back to neutral.
  function soften(p, k = 0.75) {
    const d = C.defaults(), out = { ...p };
    for (const [key, v] of Object.entries(d)) if (typeof v === 'number' && !KEEP.includes(key)) out[key] = +(v + (p[key] - v) * k).toFixed(2);
    return out;
  }

  // Make the plans, render them small, and ease off any that fail the over-editing checks.
  function versions(px, w, h, scene, expert) {
    const f = measure(px, w, h, scene), extra = { mask: scene.mask, expert, face: scene.face, areas: scene.areas };
    const list = plans(px, w, h, scene, f, expert).map((plan) => {
      let image, result;
      for (let i = 0; ; i++) {
        image = C.render(px, w, h, plan.p, extra);
        result = check(f, measure(image, w, h, scene));
        if (result.cost < 0.05 || i === 4) break;
        plan.p = soften(plan.p);
      }
      return { ...plan, image, ...result };
    });
    const original = check(f, f);
    list.unshift({ name: 'Original', about: 'Left as it was.', p: C.defaults(), why: [], image: px, ...original });
    return { facts: f, list };
  }

  // Which version to show first. A photo that needed no repairs only gets the gentle one.
  // An AI taste score (CLIP) was tried here on 120 test cases and did not choose better than this rule.
  function choose(list) {
    const at = (name) => list.findIndex((v) => v.name === name), natural = at('Natural');
    return natural < 0 ? 0 : list[natural].why.length > 1 ? natural : at('Gentle');
  }

  // Turn scene scores (cosine similarities) into one kind. An unsure guess becomes 'other', whose limits are the safest.
  // Documents are treated so differently that they need a sure guess and almost no colour.
  function sceneKind(scores, sat, objects = []) {
    const top = Math.max(...Object.values(scores)), odds = Object.entries(scores).map(([k, v]) => [k, Math.exp(100 * (v - top))]);
    const total = odds.reduce((a, [, v]) => a + v, 0);
    const list = odds.map(([k, v]) => [k, v / total]).filter(([k, v]) => k !== 'document' || (v > 0.8 && sat < 0.15)).sort((a, b) => b[1] - a[1]);
    const kind = list[0][1] > 0.3 ? list[0][0] : 'other';
    // Someone at a podium or in bright clothes can be scored as a product or food. A large person settles it.
    const people = objects.filter((o) => o.label === 'person' && o.w * o.h > 0.12).length;
    return people && ['product', 'food', 'document', 'other'].includes(kind) ? (people > 2 ? 'group' : 'portrait') : kind;
  }

  const api = { SCENES, OUTDOOR, MAYBE, outdoorAreas, greyLight, sceneKind, measure, versions, choose, tintRepair, check, soften, balance, lightColour, skinHue };
  if (typeof module !== 'undefined') module.exports = api; else root.Autopilot = api;
})(this);
