// How the camera moved, where shots change, and how to make a shaky path smooth. Pure logic, no page needed.
// Positions are in parts of the picture's width, measured from its middle. a = angle, s = log of the zoom.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const STILL = Object.freeze({ x: 0, y: 0, a: 0, s: 0 });

export function greyLevels(px, w, h) {
  let d = new Float32Array(w * h);
  for (let i = 0, j = 0; j < d.length; i += 4, j++) d[j] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  const levels = [{ w, h, d }];
  while (levels.length < 4 && Math.min(w, h) > 40) {
    const W = w >> 1, H = h >> 1, s = d;
    d = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = 2 * y * w + 2 * x; d[y * W + x] = (s[k] + s[k + 1] + s[k + w] + s[k + w + 1]) / 4; }
    levels.push({ w: W, h: H, d }); w = W; h = H;
  }
  return levels;
}

const R = 4, SIDE = 2 * R + 1, patch = new Float32Array(SIDE * SIDE), gx = new Float32Array(SIDE * SIDE), gy = new Float32Array(SIDE * SIDE);
function sample({ w, h, d }, x, y) {
  x = clamp(x, 0, w - 1.001); y = clamp(y, 0, h - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, k = y0 * w + x0;
  return (d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fy) + (d[k + w] * (1 - fx) + d[k + w + 1] * fx) * fy;
}

// Good places to follow: spots with detail in both directions, spread over the picture.
function corners({ w, h, d }) {
  const found = [], nx = 14, ny = 8;
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    let best = 0, at;
    for (let k = 0; k < 6; k++) {
      const x = Math.round(((cx + 0.2 + 0.3 * (k % 3)) * w) / nx), y = Math.round(((cy + 0.25 + 0.5 * (k >> 1 & 1)) * h) / ny);
      if (x < R + 2 || y < R + 2 || x > w - R - 3 || y > h - R - 3) continue;
      let xx = 0, yy = 0, xy = 0;
      for (let j = -R; j <= R; j += 2) for (let i = -R; i <= R; i += 2) { const q = (y + j) * w + x + i, u = d[q + 1] - d[q - 1], v = d[q + w] - d[q - w]; xx += u * u; yy += v * v; xy += u * v; }
      const weakest = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
      if (weakest > best) { best = weakest; at = [x, y]; }
    }
    if (best > 150) found.push(at);
  }
  return found;
}

// Follow one spot from picture A to picture B, coarse to fine (Lucas-Kanade).
function follow(A, B, x, y) {
  let dx = 0, dy = 0, error = 0;
  for (let l = A.length - 1; l >= 0; l--) {
    const k = 1 / (1 << l), px = (x + 0.5) * k - 0.5, py = (y + 0.5) * k - 0.5, a = A[l], b = B[l];
    if (l < A.length - 1) { dx *= 2; dy *= 2; }
    let xx = 1e-3, yy = 1e-3, xy = 0;
    for (let j = -R, n = 0; j <= R; j++) for (let i = -R; i <= R; i++, n++) {
      patch[n] = sample(a, px + i, py + j);
      gx[n] = (sample(a, px + i + 1, py + j) - sample(a, px + i - 1, py + j)) / 2; gy[n] = (sample(a, px + i, py + j + 1) - sample(a, px + i, py + j - 1)) / 2;
      xx += gx[n] ** 2; yy += gy[n] ** 2; xy += gx[n] * gy[n];
    }
    const det = xx * yy - xy * xy;
    if (det < 1) continue;
    for (let step = 0; step < 8; step++) {
      let bx = 0, by = 0; error = 0;
      for (let j = -R, n = 0; j <= R; j++) for (let i = -R; i <= R; i++, n++) { const e = patch[n] - sample(b, px + i + dx, py + j + dy); bx += e * gx[n]; by += e * gy[n]; error += Math.abs(e); }
      const ux = (yy * bx - xy * by) / det, uy = (xx * by - xy * bx) / det;
      dx += ux; dy += uy;
      if (Math.abs(ux) + Math.abs(uy) < 0.02) break;
    }
  }
  const nx = x + dx, ny = y + dy;
  return error / patch.length < 14 && nx > 0 && ny > 0 && nx < A[0].w && ny < A[0].h ? [nx, ny] : null;
}

// Best move + turn + zoom that takes the points p to the points q (least squares).
function fit(pairs) {
  let n = pairs.length, px = 0, py = 0, qx = 0, qy = 0, c = 0, s = 0, len = 0;
  for (const [a, b, u, v] of pairs) { px += a / n; py += b / n; qx += u / n; qy += v / n; }
  for (const [a, b, u, v] of pairs) { const x = a - px, y = b - py, X = u - qx, Y = v - qy; c += x * X + y * Y; s += x * Y - y * X; len += x * x + y * y; }
  if (len < 1e-9) return null;
  c /= len; s /= len;
  return { c, d: s, tx: qx - (c * px - s * py), ty: qy - (s * px + c * py) };
}

// Movement of the picture between two frames. People walking through are outvoted by the background. null = could not tell.
export function movement(A, B) {
  const { w, h } = A[0], pairs = [];
  for (const [x, y] of corners(A[0])) { const to = follow(A, B, x, y); if (to) pairs.push([(x - w / 2) / w, (y - h / 2) / w, (to[0] - w / 2) / w, (to[1] - h / 2) / w]); }
  if (pairs.length < 6) return null;
  let seed = 7, best = [];
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n, close = 0.6 / w;
  const agree = (m) => pairs.filter(([a, b, u, v]) => Math.hypot(m.c * a - m.d * b + m.tx - u, m.d * a + m.c * b + m.ty - v) < close);
  for (let k = 0; k < 80 && best.length < pairs.length * 0.95; k++) {
    const m = fit([pairs[next(pairs.length)], pairs[next(pairs.length)]]);
    if (!m || Math.abs(Math.hypot(m.c, m.d) - 1) > 0.15) continue;
    const good = agree(m);
    if (good.length > best.length) best = good;
  }
  if (best.length < Math.max(5, pairs.length * 0.3)) return null;
  const m = fit(best);
  return { x: m.tx, y: m.ty, a: Math.atan2(m.d, m.c), s: Math.log(Math.hypot(m.c, m.d)) };
}

// Colours of a frame in 64 boxes, to notice when the video jumps to another shot.
const STEP = Uint8Array.from({ length: 256 }, (_, v) => Math.min(3, Math.floor(Math.sqrt(v / 256) * 4))); // finer in the dark, where evening videos live
export function colours(px) {
  const bins = new Float32Array(64), n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) bins[STEP[px[i]] * 16 + STEP[px[i + 1]] * 4 + STEP[px[i + 2]]] += 1 / n;
  return bins;
}
export const unlike = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / 2;

// Frame numbers where a new shot starts. jumps[i] = how unlike frame i is to frame i-1.
export function shotStarts(jumps, fps) {
  const starts = [0], least = Math.round(fps * 0.5);
  for (let i = 1; i < jumps.length; i++) {
    const near = [...jumps.slice(Math.max(1, i - 5), i), ...jumps.slice(i + 1, i + 6)].sort((a, b) => a - b), usual = near[near.length >> 1] ?? 0;
    if (jumps[i] > 0.22 && jumps[i] > 4 * usual + 0.05 && i - starts.at(-1) >= least && jumps.length - i >= least / 2) starts.push(i);
  }
  return starts;
}

// Smooth a row of numbers. The ends are continued in the same direction, so a pan stays a pan.
export function smoothRow(v, sigma) {
  const n = v.length, r = Math.min(n - 1, Math.ceil(sigma * 2.5)), out = new Float64Array(n);
  if (r < 1) return Float64Array.from(v);
  const k = Array.from({ length: r + 1 }, (_, i) => Math.exp((-i * i) / (2 * sigma * sigma)));
  const at = (i) => (i < 0 ? 2 * v[0] - v[-i] : i >= n ? 2 * v[n - 1] - v[2 * n - 2 - i] : v[i]);
  for (let i = 0; i < n; i++) { let sum = v[i], total = 1; for (let j = 1; j <= r; j++) { sum += k[j] * (at(i - j) + at(i + j)); total += 2 * k[j]; } out[i] = sum / total; }
  return out;
}

// How far to zoom in so that no empty edge shows after moving a frame by m. shape = height / width.
export function zoomFor(m, shape) {
  let z = 1;
  for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) {
    // shortcut: solved by a few rounds, not exactly; enough for the small moves made here.
    for (let k = 0; k < 12; k++) {
      const [x, y] = sourceOf(m, z, cx, cy * shape), over = Math.max(Math.abs(x) / 0.5, Math.abs(y) / (0.5 * shape));
      if (over <= 1.0001) break;
      z *= over;
    }
  }
  return z;
}
// The place in the original frame that ends up at (x, y) after moving it by m and zooming in by z.
export function sourceOf(m, z, x, y) {
  const u = x / z - m.x, v = y / z - m.y, c = Math.cos(m.a), s = Math.sin(m.a), k = Math.exp(-m.s);
  return [(c * u + s * v) * k, (c * v - s * u) * k];
}

// One movement after another, and a movement backwards.
export function joined(a, b) { const k = Math.exp(b.s), c = Math.cos(b.a) * k, d = Math.sin(b.a) * k; return { x: c * a.x - d * a.y + b.x, y: d * a.x + c * a.y + b.y, a: a.a + b.a, s: a.s + b.s }; }
export function undo(m) { const k = Math.exp(-m.s), c = Math.cos(m.a) * k, d = Math.sin(m.a) * k; return { x: -(c * m.x + d * m.y), y: -(c * m.y - d * m.x), a: -m.a, s: -m.s }; }

// moves[i] = movement from frame i-1 to i (null = unknown). Returns, per frame, how to move it; and per shot its zoom and how shaky it was.
export function steady(moves, starts, fps, shape, { most = 1.13 } = {}) {
  const fix = moves.map(() => STILL), shots = [];
  starts.forEach((from, n) => {
    const to = starts[n + 1] ?? moves.length, path = { x: [], y: [], a: [], s: [] };
    let at = STILL;
    for (let i = from; i < to; i++) { if (i > from && moves[i]) at = joined(at, moves[i]); for (const k in path) path[k].push(at[k]); }
    const place = (i) => ({ x: path.x[i], y: path.y[i], a: path.a[i], s: path.s[i] });
    const correction = (sigma, part = 1) => {
      const smooth = Object.fromEntries(Object.keys(path).map((k) => [k, smoothRow(path[k], sigma * fps)]));
      return path.x.map((_, i) => joined(undo(place(i)), Object.fromEntries(Object.keys(path).map((k) => [k, path[k][i] + (smooth[k][i] - path[k][i]) * part]))));
    };
    const size = (list) => Math.sqrt(list.reduce((sum, m) => sum + m.x * m.x + m.y * m.y + (m.a * 0.3) ** 2, 0) / list.length);
    const shake = size(correction(0.4)), known = moves.slice(from + 1, to).filter(Boolean).length / Math.max(1, to - from - 1);
    if (shake < 0.0008 || known < 0.6 || to - from < fps * 0.5) { shots.push({ from, to, shake, zoom: 1, steady: false }); return; }
    // Smooth as strongly as the zoom allows; the shakier the shot, the less of it can be taken out.
    let chosen, zoom;
    for (const [sigma, part] of [[1.2, 1], [0.8, 1], [0.5, 1], [0.35, 1], [0.35, 0.75], [0.35, 0.5], [0.35, 0.3]]) {
      chosen = correction(sigma, part); zoom = Math.max(...chosen.map((m) => zoomFor(m, shape)));
      if (zoom <= most) break;
    }
    if (zoom > most) { // a few wild frames: give those less of the correction
      zoom = most;
      chosen = chosen.map((m) => { let k = 1, t = m; while (k > 0.05 && zoomFor(t, shape) > most) { k -= 0.1; t = Object.fromEntries(Object.entries(m).map(([key, v]) => [key, v * Math.max(0, k)])); } return t; });
    }
    chosen.forEach((m, i) => { fix[from + i] = m; });
    shots.push({ from, to, shake, zoom, steady: true });
  });
  return { fix, shots };
}

// Useless beginnings and ends: black, or the phone being raised or lowered. frames = [{ t, light, move }]. Returns [start, end] in seconds.
export function usefulPart(frames, duration) {
  const reach = Math.min(2.5, duration * 0.2), usual = frames.map((f) => f.move).sort((a, b) => a - b)[frames.length >> 1] ?? 0;
  const bad = (f) => f.light < 8 || f.move > Math.max(0.02, usual * 5);
  const scan = (list, edge) => { let cut = 0; for (const f of list) { const d = Math.abs(f.t - edge); if (d > reach) break; if (d - cut > 0.4) break; if (bad(f)) cut = d + 0.05; } return cut; };
  const last = frames.at(-1)?.t ?? duration, begin = scan(frames, frames[0]?.t ?? 0), end = scan([...frames].reverse(), last);
  return [begin, end ? last - end : duration];
}

// Remove lamp flicker: how much brighter or darker each frame should be. Slow changes (clouds, turning around) are left alone.
export function evenLight(lights, starts) {
  const gain = lights.map(() => 1);
  let strongest = 0;
  starts.forEach((from, n) => {
    const row = lights.slice(from, starts[n + 1] ?? lights.length), smooth = smoothRow(row, 5);
    if (row.length < 12) return;
    // Flicker goes up and down all the time; a person walking past does not.
    let turns = 0;
    for (let i = 2; i < row.length; i++) if ((row[i] - row[i - 1]) * (row[i - 1] - row[i - 2]) < 0) turns++;
    const size = Math.sqrt(row.reduce((sum, v, i) => sum + ((v - smooth[i]) / Math.max(8, v)) ** 2, 0) / row.length);
    if (turns < row.length * 0.4 || size < 0.015) return;
    strongest = Math.max(strongest, size);
    row.forEach((v, i) => { gain[from + i] = clamp(smooth[i] / Math.max(4, v), 0.85, 1.18); });
  });
  return { gain, flicker: strongest };
}

// Where to look when the picture is cut to another shape. faces = [{ t, x, size }], x from 0 to 1. Returns x per frame time, 0 to 1.
export function framing(faces, times, starts) {
  const out = times.map(() => 0.5);
  starts.forEach((from, n) => {
    const to = starts[n + 1] ?? times.length, seen = faces.filter((f) => f.t >= times[from] - 0.01 && f.t <= times[to - 1] + 0.01);
    if (!seen.length) return;
    const row = [];
    let k = 0, x = seen[0].x;
    for (let i = from; i < to; i++) {
      while (k < seen.length && seen[k].t <= times[i]) { if (Math.abs(seen[k].x - x) > 0.05) x = seen[k].x; k++; } // small head moves do not move the camera
      row.push(x);
    }
    const fps = (to - from) / Math.max(0.1, times[to - 1] - times[from]);
    smoothRow(row, fps * 0.6).forEach((v, i) => { out[from + i] = v; });
  });
  return out;
}
