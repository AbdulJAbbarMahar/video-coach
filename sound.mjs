// Everything that happens to the sound, at 48,000 samples a second. Pure logic, no page needed.
export const RATE = 48000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), dB = (v) => 20 * Math.log10(Math.max(1e-9, v)), fromDb = (v) => 10 ** (v / 20);

// ---- Voice cleaning around the DeepFilterNet3 model: sound -> what the model reads, and its answer -> clean sound.
// Follows the DSP description on the model's page: 960 samples per window, 480 apart, 32 hearing bands.
const N = 960, HOP = 480, BINS = 481, BANDS = 32, LOW = 96;
const windowed = Float32Array.from({ length: N }, (_, n) => Math.sin((Math.PI / 2) * Math.sin((Math.PI * (n + 0.5)) / N) ** 2));
export function bandWidths() {
  const erb = (f) => 9.265 * Math.log(1 + f / (24.7 * 9.265)), back = (e) => 24.7 * 9.265 * (Math.exp(e / 9.265) - 1), top = erb(RATE / 2), out = [];
  let before = 0, extra = 0;
  for (let i = 1; i <= BANDS; i++) {
    const at = Math.round(back((i * top) / BANDS) / (RATE / N));
    let n = at - before - extra;
    if (n < 2) { extra = 2 - n; n = 2; } else extra = 0;
    out.push(n); before = at;
  }
  out[BANDS - 1] += 1;
  out[BANDS - 1] -= Math.max(0, out.reduce((a, b) => a + b, 0) - BINS);
  return out;
}
const WIDTHS = bandWidths(), BAND = Uint8Array.from(WIDTHS.flatMap((n, b) => Array(n).fill(b)));

// Fourier transform for 960 points (960 = 2*2*2*2*2*2*3*5).
const twiddle = Array.from({ length: N }, (_, k) => [Math.cos((2 * Math.PI * k) / N), -Math.sin((2 * Math.PI * k) / N)]).flat();
const TW = Float64Array.from(twiddle), FACTORS = [4, 4, 4, 3, 5];
function transform(re, im, outRe, outIm, sign) {
  const go = (from, step, to, n, level) => {
    if (n === 1) { outRe[to] = re[from]; outIm[to] = im[from]; return; }
    const r = FACTORS[level], m = n / r;
    for (let q = 0; q < r; q++) go(from + q * step, step * r, to + q * m, m, level + 1);
    const tr = [0, 0, 0, 0, 0], ti = [0, 0, 0, 0, 0], jump = N / n;
    for (let k = 0; k < m; k++) {
      for (let q = 0; q < r; q++) { const j = to + k + q * m, t = 2 * ((q * k * jump) % N), c = TW[t], s = sign * TW[t + 1]; tr[q] = outRe[j] * c - outIm[j] * s; ti[q] = outRe[j] * s + outIm[j] * c; }
      if (r === 4) {
        const ar = tr[0] + tr[2], ai = ti[0] + ti[2], br = tr[0] - tr[2], bi = ti[0] - ti[2], cr = tr[1] + tr[3], ci = ti[1] + ti[3], dr = sign * (ti[1] - ti[3]), di = -sign * (tr[1] - tr[3]), o = to + k;
        outRe[o] = ar + cr; outIm[o] = ai + ci; outRe[o + m] = br + dr; outIm[o + m] = bi + di; outRe[o + 2 * m] = ar - cr; outIm[o + 2 * m] = ai - ci; outRe[o + 3 * m] = br - dr; outIm[o + 3 * m] = bi - di;
      } else for (let p = 0; p < r; p++) {
        let sr = 0, si = 0;
        for (let q = 0; q < r; q++) { const t = 2 * (((p * q) % r) * (N / r)), c = TW[t], s = sign * TW[t + 1]; sr += tr[q] * c - ti[q] * s; si += tr[q] * s + ti[q] * c; }
        outRe[to + k + p * m] = sr; outIm[to + k + p * m] = si;
      }
    }
  };
  go(0, 1, 0, N, 0);
}

// Sound (one channel) -> spectrum per frame and the two inputs of the model.
export function analyse(x) {
  const T = Math.ceil(x.length / HOP) + 2, spec = new Float32Array(T * BINS * 2), bands = new Float32Array(T * BANDS), low = new Float32Array(2 * T * LOW);
  const re = new Float64Array(N), im = new Float64Array(N), R = new Float64Array(N), I = new Float64Array(N), at = (t, n) => { const j = (t - 1) * HOP + n; return j >= 0 && j < x.length ? x[j] * windowed[n] : 0; };
  for (let t = 0; t < T; t += 2) { // two frames in one go: one as real part, one as imaginary part
    for (let n = 0; n < N; n++) { re[n] = at(t, n); im[n] = t + 1 < T ? at(t + 1, n) : 0; }
    transform(re, im, R, I, 1);
    for (let k = 0; k < BINS; k++) {
      const j = (N - k) % N, a = 2 * (t * BINS + k), b = a + 2 * BINS;
      spec[a] = (R[k] + R[j]) / 2 / N; spec[a + 1] = (I[k] - I[j]) / 2 / N;
      if (t + 1 < T) { spec[b] = (I[k] + I[j]) / 2 / N; spec[b + 1] = (R[j] - R[k]) / 2 / N; }
    }
  }
  const mean = Float64Array.from({ length: BANDS }, (_, b) => -60 - (30 * b) / (BANDS - 1)), size = Float64Array.from({ length: LOW }, (_, k) => 0.001 - (0.0009 * k) / (LOW - 1));
  for (let t = 0; t < T; t++) {
    for (let b = 0, k = 0; b < BANDS; b++) {
      let power = 0;
      for (let n = 0; n < WIDTHS[b]; n++, k++) { const j = 2 * (t * BINS + k); power += (spec[j] ** 2 + spec[j + 1] ** 2) / WIDTHS[b]; }
      const level = 10 * Math.log10(power + 1e-10);
      mean[b] = level * 0.01 + mean[b] * 0.99;
      bands[t * BANDS + b] = (level - mean[b]) / 40;
    }
    for (let k = 0; k < LOW; k++) {
      const j = 2 * (t * BINS + k);
      size[k] = Math.hypot(spec[j], spec[j + 1]) * 0.01 + size[k] * 0.99;
      const s = Math.sqrt(size[k]);
      low[t * LOW + k] = spec[j] / s; low[(T + t) * LOW + k] = spec[j + 1] / s;
    }
  }
  return { T, spec, bands, low };
}

// The model's answer for all frames -> clean sound of `length` samples.
export function rebuild({ T, spec }, mask, coefs, length) {
  const out = new Float32Array(length), re = new Float64Array(N), im = new Float64Array(N), R = new Float64Array(N), I = new Float64Array(N);
  const clean = (t, k) => {
    const j = 2 * (t * BINS + k);
    if (k >= LOW) { const g = mask[t * BANDS + BAND[k]]; return [spec[j] * g, spec[j + 1] * g]; }
    let a = 0, b = 0;
    for (let o = 0; o < 5; o++) { // two frames back to two frames ahead
      const s = t + o - 2;
      if (s < 0 || s >= T) continue;
      const q = 2 * ((o * T + t) * LOW + k), cr = coefs[q], ci = coefs[q + 1], p = 2 * (s * BINS + k);
      a += spec[p] * cr - spec[p + 1] * ci; b += spec[p] * ci + spec[p + 1] * cr;
    }
    return [a, b];
  };
  for (let t = 0; t < T; t += 2) {
    for (let k = 0; k < BINS; k++) {
      const [a, b] = clean(t, k), [c, d] = t + 1 < T ? clean(t + 1, k) : [0, 0], j = (N - k) % N, edge = k === 0 || k === N / 2, B = edge ? 0 : b, D = edge ? 0 : d;
      re[k] = a - D; im[k] = B + c; re[j] = a + D; im[j] = c - B;
    }
    transform(re, im, R, I, -1);
    for (let n = 0; n < N; n++) {
      const i = (t - 1) * HOP + n;
      if (i >= 0 && i < length) out[i] += R[n] * windowed[n];
      if (i + HOP >= 0 && i + HOP < length && t + 1 < T) out[i + HOP] += I[n] * windowed[n];
    }
  }
  return out;
}

// ---- Filters, loudness, levelling.
function filter(x, [b0, b1, b2, a1, a2]) {
  const out = new Float32Array(x.length);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + s1; s1 = b1 * v - a1 * y + s2; s2 = b2 * v - a2 * y; out[i] = y; }
  return out;
}
export const cutLow = (x, f) => { const w = (2 * Math.PI * f) / RATE, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al; return filter(x, [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0]); };
// Louder or softer above (high) a pitch.
export function shelf(x, f, gain) {
  const A = 10 ** (gain / 40), w = (2 * Math.PI * f) / RATE, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, r = 2 * Math.sqrt(A) * al, a0 = A + 1 - (A - 1) * c + r;
  return filter(x, [(A * (A + 1 + (A - 1) * c + r)) / a0, (-2 * A * (A - 1 + (A + 1) * c)) / a0, (A * (A + 1 + (A - 1) * c - r)) / a0, (2 * (A - 1 - (A + 1) * c)) / a0, (A + 1 - (A - 1) * c - r) / a0]);
}

// Loudness as people hear it (LUFS, ITU-R BS.1770): quiet stretches do not count.
export function loudness(channels) {
  const step = RATE / 10, blocks = [], weighted = channels.map((x) => filter(filter(x, [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]), [1, -2, 1, -1.99004745483398, 0.99007225036621]));
  const part = weighted.map((x) => Float64Array.from({ length: Math.floor(x.length / step) }, (_, i) => { let s = 0; for (let j = i * step; j < (i + 1) * step; j++) s += x[j] * x[j]; return s / step; }));
  for (let i = 0; i + 4 <= part[0].length; i++) blocks.push(part.reduce((sum, p) => sum + (p[i] + p[i + 1] + p[i + 2] + p[i + 3]) / 4, 0));
  const level = (list) => -0.691 + 10 * Math.log10(list.reduce((a, b) => a + b, 0) / list.length), above = (list, l) => list.filter((v) => -0.691 + 10 * Math.log10(v + 1e-12) > l);
  const heard = above(blocks, -70);
  if (!heard.length) return -Infinity;
  return level(above(heard, level(heard) - 10));
}

// Loudness of short pieces (20 ms), in dB.
export function levels(x, size = RATE / 50) {
  return Float32Array.from({ length: Math.ceil(x.length / size) }, (_, i) => { let s = 0; const end = Math.min(x.length, (i + 1) * size); for (let j = i * size; j < end; j++) s += x[j] * x[j]; return dB(Math.sqrt(s / Math.max(1, end - i * size))); });
}

// Where somebody speaks, measured on the cleaned voice. on = per 20 ms; pauses = [[from, to]] in seconds between words.
export function speech(clean) {
  const level = levels(clean), sorted = [...level].sort((a, b) => a - b), loud = sorted[Math.floor(sorted.length * 0.95)] ?? -90, line = Math.max(loud - 28, -52);
  const on = Uint8Array.from(level, (v) => (v > line ? 1 : 0)), pauses = [];
  let quiet = -1;
  for (let i = 0; i <= on.length; i++) {
    const talk = i < on.length && on[i] && (on[i + 1] || on[i - 1]); // one lone click is not a word
    if (!talk && i < on.length) { if (quiet < 0) quiet = i; } else if (quiet >= 0) { if (i - quiet >= 15) pauses.push([quiet / 50, i / 50]); quiet = -1; }
  }
  return { on, pauses, share: on.reduce((a, b) => a + b, 0) / Math.max(1, on.length) };
}

// Bring quiet and loud sentences closer together, then hold back sudden loud words. on = where somebody speaks.
function level(channels, on) {
  const size = RATE / 50, each = channels.map((x) => levels(x)), loud = each[0].map((_, i) => 10 * Math.log10(each.reduce((s, l) => s + 10 ** (l[i] / 10), 0) / each.length));
  const talk = [...loud].filter((_, i) => on[i]).sort((a, b) => a - b), usual = talk[talk.length >> 1] ?? -30, gain = new Float32Array(loud.length);
  let slow = 0;
  for (let i = 0; i < loud.length; i++) { // about 1.5 seconds before and after decide
    let s = 0, n = 0;
    for (let j = Math.max(0, i - 75); j <= Math.min(loud.length - 1, i + 75); j += 3) if (on[j]) { s += loud[j]; n++; }
    if (n > 4) slow = clamp((usual - s / n) * 0.7, -8, 8);
    gain[i] = slow;
  }
  let hold = 0;
  for (let i = 0; i < loud.length; i++) { const over = Math.max(0, loud[i] + gain[i] - usual - 4) * 0.6; hold = over > hold ? over : hold + (over - hold) * 0.12; gain[i] -= hold; }
  for (let i = 1; i < gain.length; i++) gain[i] = gain[i - 1] + (gain[i] - gain[i - 1]) * 0.35;
  return channels.map((x) => ramp(x, gain, size));
}
const ramp = (x, gains, size) => Float32Array.from(x, (v, i) => { const p = i / size, k = p | 0, a = gains[Math.min(k, gains.length - 1)], b = gains[Math.min(k + 1, gains.length - 1)]; return v * fromDb(a + (b - a) * (p - k)); });

// Never louder than the ceiling: looks 5 ms ahead and turns down in time, instead of cutting the tops off.
export function limit(channels, ceiling = -1.5) {
  const most = fromDb(ceiling), ahead = 240, n = channels[0].length, need = new Float32Array(n), out = channels.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) { let p = 0; for (const x of channels) { const v = Math.abs(x[i]); if (v > p) p = v; } need[i] = p > most ? most / p : 1; }
  // The lowest value of the next 5 ms, then faded in over the same 5 ms.
  const low = new Float32Array(n + ahead).fill(1), queue = new Int32Array(n + 1);
  for (let i = 0, head = 0, tail = 0; i < n + ahead; i++) {
    if (i < n) { while (tail > head && need[queue[tail - 1]] >= need[i]) tail--; queue[tail++] = i; }
    while (head < tail && queue[head] <= i - ahead) head++;
    low[i] = head < tail ? need[queue[head]] : 1;
  }
  let sum = ahead, g = 1;
  for (let i = 0; i < n; i++) {
    // low[i + ahead - 1] covers i .. i+ahead-1; the average over the last 5 ms of it reaches the wanted value in time.
    sum += low[i + ahead - 1] - (i - 1 >= 0 ? low[i - 1] : 1);
    const want = sum / ahead;
    g = want < g ? want : g + (want - g) * 0.0004;
    out.forEach((o, c) => { o[i] = clamp(channels[c][i] * g, -most, most); });
  }
  return out;
}

const GOAL = -14; // what YouTube, TikTok and Instagram play at
// original = [left, right?]; clean = cleaned voice or null; kind 'voice' or 'other' (music, nature, engines). Returns the finished channels.
export function finish(original, { clean, on, kind, strength = 1, goal = GOAL }) {
  let x = original, before = loudness(original);
  if (kind === 'voice') {
    if (clean && strength) { // a little of the room stays, or the voice sounds cut out
      const keep = (1 - strength) + strength * 0.07;
      x = original.map((o) => Float32Array.from(o, (v, i) => clean[i] * (1 - keep) + v * keep));
    }
    x = x.map((c) => cutLow(c, 80));
    // Muffled voices get some of the pitch range back that makes words clear.
    const energy = (y) => { let s = 0, n = 0; on.forEach((o, i) => { if (o) for (let j = i * 960; j < Math.min(y.length, (i + 1) * 960); j += 2) { s += y[j] * y[j]; n++; } }); return 10 * Math.log10(s / Math.max(1, n) + 1e-12); };
    const muffled = energy(x[0]) - energy(cutLow(cutLow(x[0], 2500), 2500)), lift = clamp((muffled - 17) * 0.5, 0, 6);
    if (lift > 0.5) x = x.map((c) => shelf(c, 2500, lift));
    x = level(x, on);
  }
  const now = loudness(x), wish = Number.isFinite(now) ? clamp(goal - now, -20, kind === 'voice' ? 30 : 12) : 0;
  x = x.map((c) => c.map((v) => v * fromDb(wish)));
  return { channels: limit(x), before, after: loudness(limit(x)) };
}

// Music for a finished video of n samples. It gets quieter while somebody speaks and comes back in the pauses. music = channels, repeated if too short.
export function musicBed(n, music, on, amount) {
  const m0 = loudness(music), base = Number.isFinite(m0) ? -16 - m0 + (amount - 1) * 24 : 0, gains = new Float32Array(Math.ceil(n / 960) + 1);
  let g = base, talk = 0;
  for (let i = 0; i < gains.length; i++) { if (on?.[i] || on?.[i + 10]) talk = 25; else talk--; const want = base - (talk > 0 ? 10 : 0); g += (want - g) * (want < g ? 0.15 : 0.04); gains[i] = g; }
  const fade = Math.min(n / 4, RATE * 2), long = music[0].length;
  return music.map((track) => ramp(Float32Array.from({ length: n }, (_, i) => track[i % long] * Math.min(1, i / 480, (n - i) / fade)), gains, 960));
}
// Sound and music together, never too loud. Either may be missing.
export function together(x, bed) {
  if (!x || !bed) return x ?? bed;
  return limit(Array.from({ length: Math.max(x.length, bed.length) }, (_, c) => { const a = x[c] ?? x[0], b = bed[c] ?? bed[0]; return a.map((v, i) => v + b[i]); }));
}

// The beat of a piece of music: { period, first } in seconds, or null when there is no clear one.
export function beats(channels) {
  const x = channels[0].subarray(0, RATE * 60), hop = RATE / 100, level = levels(x, hop), rise = new Float32Array(level.length);
  for (let i = 1; i < level.length; i++) rise[i] = Math.max(0, Math.max(-50, level[i]) - Math.max(-50, level[i - 1]));
  const mean = rise.reduce((a, b) => a + b, 0) / rise.length; for (let i = 0; i < rise.length; i++) rise[i] -= mean;
  const same = (lag) => { let s = 0; for (let i = 0; i + lag < rise.length; i++) s += rise[i] * (rise[i + lag] + 0.5 * ((rise[i + lag - 1] ?? 0) + (rise[i + lag + 1] ?? 0))); return s / (rise.length - lag); }, whole = same(0);
  if (rise.length < 400 || !(whole > 0.5)) return null; // too short, or nothing in it gets louder
  let lag = 0, best = 0;
  for (let l = 33; l <= 100; l++) { const s = (same(l) + same(2 * l) + same(4 * l)) * Math.exp(-0.5 * (Math.log2(l / 52) / 0.9) ** 2); if (s > best) { best = s; lag = l; } } // people tap along at about 115 a minute
  if (best < whole * 0.25) return null;
  // The distance over 8 beats gives the length of one beat more exactly.
  let far = lag * 8, top = -Infinity;
  for (let l = lag * 8 - 6; l <= lag * 8 + 6 && l < rise.length / 2; l++) { const s = same(l); if (s > top) { top = s; far = l; } }
  const period = far / 8;
  let first = 0; top = -Infinity;
  for (let o = 0; o < period; o++) { let s = 0; for (let t = o; t < rise.length; t += period) s += rise[Math.round(t)] ?? 0; if (s > top) { top = s; first = o; } }
  return { period: period / 100, first: first / 100 };
}

// Only the kept parts, joined with 10 ms fades so cuts do not click. keep = [[from, to]] in seconds.
export function cutSound(channels, keep) {
  const parts = keep.map(([a, b]) => [Math.round(a * RATE), Math.round(b * RATE)]), total = parts.reduce((s, [a, b]) => s + b - a, 0), f = 480;
  return channels.map((x) => { const out = new Float32Array(total); let at = 0; for (const [a, b] of parts) { const n = b - a; for (let i = 0; i < n; i++) out[at + i] = (x[a + i] ?? 0) * Math.min(1, (i + 1) / f, (n - i) / f); at += n; } return out; });
}

export function wav(channels) {
  const n = channels[0].length, c = channels.length, view = new DataView(new ArrayBuffer(44 + n * c * 2)), text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n * c * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, c, true); view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * c * 2, true); view.setUint16(32, c * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * c * 2, true);
  const out = new Int16Array(view.buffer, 44);
  for (let i = 0, j = 0; i < n; i++) for (let k = 0; k < c; k++) out[j++] = clamp(channels[k][i], -1, 1) * 32767;
  return view.buffer;
}
