// Colour and tone learned from a professional retoucher.
// Model: "Image-Adaptive 3D LUT" by Zeng et al., Apache-2.0, trained on 5,000 photos retouched by an expert.
// A small network looks at the photo and mixes three colour tables; the result is one table for this photo.
(function (root) {
  const SIZE = 256, N = 33;
  // [filters, kernel, stride, padding, normalised], in the order the weights are stored in expert.bin.
  const LAYERS = [[16, 3, 2, 1, true], [32, 3, 2, 1, true], [64, 3, 2, 1, true], [128, 3, 2, 1, true], [128, 3, 2, 1, false], [3, 8, 1, 0, false]];

  // Bilinear resize to 256x256, channels first, 0..1.
  function input(px, w, h) {
    const out = new Float32Array(3 * SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      const sy = Math.max(0, Math.min(h - 1, ((y + 0.5) * h) / SIZE - 0.5)), y0 = sy | 0, y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < SIZE; x++) {
        const sx = Math.max(0, Math.min(w - 1, ((x + 0.5) * w) / SIZE - 0.5)), x0 = sx | 0, x1 = Math.min(w - 1, x0 + 1), fx = sx - x0;
        for (let c = 0; c < 3; c++) {
          const a = px[(y0 * w + x0) * 4 + c], b = px[(y0 * w + x1) * 4 + c], d = px[(y1 * w + x0) * 4 + c], e = px[(y1 * w + x1) * 4 + c];
          out[(c * SIZE + y) * SIZE + x] = ((a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy) / 255;
        }
      }
    }
    return out;
  }

  // Returns { size, data } for this photo; data is [channel][blue][green][red].
  function table(px, w, h, weights) {
    let maps = input(px, w, h), inC = 3, size = SIZE, at = 0;
    const take = (n) => weights.subarray(at, (at += n));
    for (const [outC, k, stride, pad, norm] of LAYERS) {
      const kernel = take(outC * inC * k * k), bias = take(outC), outSize = Math.floor((size + 2 * pad - k) / stride) + 1;
      const next = new Float32Array(outC * outSize * outSize);
      for (let o = 0; o < outC; o++) {
        const base = o * outSize * outSize;
        for (let i = 0; i < inC; i++) for (let ky = 0; ky < k; ky++) for (let kx = 0; kx < k; kx++) {
          const weight = kernel[((o * inC + i) * k + ky) * k + kx];
          for (let y = 0; y < outSize; y++) {
            const sy = y * stride + ky - pad;
            if (sy < 0 || sy >= size) continue;
            const row = (i * size + sy) * size;
            for (let x = 0; x < outSize; x++) {
              const sx = x * stride + kx - pad;
              if (sx >= 0 && sx < size) next[base + y * outSize + x] += weight * maps[row + sx];
            }
          }
        }
        for (let j = base; j < base + outSize * outSize; j++) next[j] += bias[o];
      }
      if (outC !== 3) for (let j = 0; j < next.length; j++) if (next[j] < 0) next[j] *= 0.2;
      if (norm) {
        const scale = take(outC), shift = take(outC), n = outSize * outSize;
        for (let o = 0; o < outC; o++) {
          let mean = 0, variance = 0;
          for (let j = o * n; j < (o + 1) * n; j++) mean += next[j] / n;
          for (let j = o * n; j < (o + 1) * n; j++) variance += (next[j] - mean) ** 2 / n;
          const f = scale[o] / Math.sqrt(variance + 1e-5);
          for (let j = o * n; j < (o + 1) * n; j++) next[j] = (next[j] - mean) * f + shift[o];
        }
      }
      maps = next; inC = outC; size = outSize;
    }
    const data = new Float32Array(3 * N ** 3);
    for (let t = 0; t < 3; t++) {
      const lut = take(data.length);
      for (let j = 0; j < data.length; j++) data[j] += maps[t] * lut[j] * 255;
    }
    return { size: N, data };
  }

  const api = { table };
  if (typeof module !== 'undefined') module.exports = api; else root.Expert = api;
})(this);
