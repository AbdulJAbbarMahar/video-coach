// Draws a video frame with every change applied, on the graphics card. The preview and the saved file use the same code.
const POINTS = `#version 300 es
in vec2 p; out vec2 at; void main() { at = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 at; out vec4 color;
float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
`;
// First: move the frame into place (steady, crop), and take out grain by comparing with neighbours and with the frame before.
const PLACE = HEAD + `uniform sampler2D frame, last; uniform vec4 move; uniform vec3 crop; uniform vec2 size, step1; uniform float clean, again, light, shape; uniform vec2 whole;
vec2 source(vec2 q) { // same as sourceOf() in motion.mjs
  vec2 d = vec2(crop.x + (q.x - .5) * crop.y, (q.y - .5) * crop.z) - move.xy; float c = cos(move.z), s = sin(move.z), k = exp(-move.w);
  vec2 m = vec2(c * d.x + s * d.y, c * d.y - s * d.x) * k; return vec2(m.x + .5, m.y / shape + .5); }
void main() {
  vec2 q = vec2(at.x, 1. - at.y), out1 = (q - .5) * whole;
  if (max(abs(out1.x), abs(out1.y)) > .5) { // outside the frame: a soft, darker copy of it that fills the screen
    vec2 b = (q - .5) * whole / max(whole.x, whole.y) + .5; vec3 sum = vec3(0.); float total = 0.;
    for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) { float w = exp(-float(x * x + y * y) / 6.); sum += textureLod(frame, b + vec2(x, y) * vec2(.022 * shape, .022), 5.).rgb * w; total += w; }
    color = vec4(sum / total * .7 * light, 1.); return; }
  q = out1 + .5; vec2 uv = source(q); vec3 c = texture(frame, uv).rgb;
  if (clean > 0.) {
    vec3 sum = c, near = c; float total = 1., l = lum(c), limit = .02 + .07 * clean;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) if (x != 0 || y != 0) {
      vec3 n = texture(frame, uv + vec2(x, y) * step1 * 1.2).rgb; vec3 d = n - c;
      float w = exp(-float(x * x + y * y) / 5.) * exp(-dot(d, d) / (limit * limit)); sum += n * w; total += w; near += n; }
    c = mix(c, sum / total, min(1., clean * 1.4)); near /= 25.;
    if (again > 0.) { // what did not move since the last frame can be averaged over time, which keeps detail
      vec3 b = texture(last, at).rgb / light; vec3 t = (texture(last, at + vec2(step1.x, 0.) * 2.).rgb + texture(last, at - vec2(step1.x, 0.) * 2.).rgb + texture(last, at + vec2(0., step1.y) * 2.).rgb + texture(last, at - vec2(0., step1.y) * 2.).rgb) / 4. / light;
      float same = 1. - smoothstep(.012, .05, length(t - near)); c = mix(c, b, same * min(.8, clean * 1.2)); }
  }
  color = vec4(c * light, 1.);
}`;
// Then: colours from the table, sharpness, darker corners, film grain and the captions on top.
const FINISH = HEAD + `uniform sampler2D placed, words; uniform sampler3D table; uniform vec2 dot1; uniform float sharp, corners, grain, seed, plain, side; uniform vec4 black;
float noise(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32 + seed); return fract(p.x * p.y); }
void main() {
  vec3 c = texture(placed, at).rgb;
  if (sharp != 0.) { vec3 b = (texture(placed, at + vec2(dot1.x, 0.)).rgb + texture(placed, at - vec2(dot1.x, 0.)).rgb + texture(placed, at + vec2(0., dot1.y)).rgb + texture(placed, at - vec2(0., dot1.y)).rgb) / 4.;
    c += clamp((lum(c) - lum(b)) * sharp, -.08, .08); }
  c = clamp(c, 0., 1.);
  if (plain < .5) { float n = float(textureSize(table, 0).x); c = texture(table, (c * (n - 1.) + .5) / n).rgb; }
  vec2 o = at - .5; c *= 1. - corners * .6 * clamp(dot(o, o) * 2.4 - .2, 0., 1.);
  c += (noise(gl_FragCoord.xy / side) - .5) * (grain * .14 + .004); // a trace of noise also hides bands in skies
  vec4 w = texture(words, vec2(at.x, 1. - at.y)); c = mix(c, w.rgb / max(w.a, .001), w.a);
  color = vec4(c, 1.);
}`;

export function painter(canvas) {
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!gl) throw new Error('This browser cannot use the graphics card (WebGL 2).');
  const fine = gl.getExtension('EXT_color_buffer_float');
  const program = (code) => {
    const made = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, POINTS], [gl.FRAGMENT_SHADER, code]]) {
      const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(made, s);
    }
    gl.bindAttribLocation(made, 0, 'p'); gl.linkProgram(made);
    const names = {};
    for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(made, i); names[name] = gl.getUniformLocation(made, name); }
    return { made, names };
  };
  const place = program(PLACE), finish = program(FINISH);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const texture = (unit, kind = gl.TEXTURE_2D) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) if (k !== gl.TEXTURE_WRAP_R || kind === gl.TEXTURE_3D) gl.texParameteri(kind, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  };
  const frame = texture(0), words = texture(1), table = texture(2, gl.TEXTURE_3D), stores = [texture(3), texture(3)], frames = stores.map(() => gl.createFramebuffer());
  const clear = new Uint8Array(4);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, words); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, clear);
  gl.activeTexture(gl.TEXTURE2); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, clear);
  let now = 0, size = '', shownTable, shownWords, lastTime = NaN;

  return {
    resize(w, h) {
      if (size === w + 'x' + h) return;
      canvas.width = w; canvas.height = h; size = w + 'x' + h; lastTime = NaN;
      stores.forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, t);
        if (fine) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, frames[i]); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      });
    },
    // source = picture of the original frame. look = { time, move, zoom, x, cut: [w, h] (part of the frame shown), shape, light, clean, table, sharp, corners, grain, captions }.
    draw(source, sw, sh, look) {
      const { width: w, height: h } = canvas, m = look.move ?? { x: 0, y: 0, a: 0, s: 0 }, shape = sh / sw, z = look.zoom ?? 1, [cw, ch] = look.cut ?? [1, 1];
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, frame); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const [ww, wh] = look.whole ?? [1, 1], soft = ww > 1 || wh > 1; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (soft) gl.generateMipmap(gl.TEXTURE_2D);
      const { names: a } = place, before = now; now = 1 - now;
      gl.useProgram(place.made); gl.bindFramebuffer(gl.FRAMEBUFFER, frames[now]); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, stores[before]);
      gl.uniform1i(a.frame, 0); gl.uniform1i(a.last, 3); gl.uniform4f(a.move, m.x, m.y, m.a, m.s); gl.uniform3f(a.crop, (look.x ?? 0) / z, cw / z, (ch * shape) / z);
      gl.uniform2f(a.step1, 1 / sw, 1 / sh); gl.uniform1f(a.clean, look.clean ?? 0); gl.uniform1f(a.light, look.light ?? 1); gl.uniform1f(a.shape, shape); gl.uniform2f(a.whole, ww, wh);
      const gap = look.time - lastTime; gl.uniform1f(a.again, gap > 0 && gap < 0.2 && !look.fresh ? 1 : 0); lastTime = look.time;
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (look.table && look.table !== shownTable) {
        shownTable = look.table; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, table);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, look.table.size, look.table.size, look.table.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, look.table.data);
      }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, words);
      if (look.captions?.key !== shownWords) {
        shownWords = look.captions?.key; gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        if (look.captions) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, look.captions.canvas); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, clear);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      }
      const { names: b } = finish;
      gl.useProgram(finish.made); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, stores[now]);
      gl.uniform1i(b.placed, 3); gl.uniform1i(b.words, 1); gl.uniform1i(b.table, 2); gl.uniform2f(b.dot1, 1 / w, 1 / h); gl.uniform1f(b.plain, look.table ? 0 : 1);
      gl.uniform1f(b.sharp, look.sharp ?? 0); gl.uniform1f(b.corners, look.corners ?? 0); gl.uniform1f(b.grain, look.grain ?? 0); gl.uniform1f(b.seed, (look.time * 60) % 97); gl.uniform1f(b.side, Math.max(1, Math.max(w, h) / 1280));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // Forget the last frame, so nothing of it shines through after a jump.
    jump() { lastTime = NaN; },
  };
}

// All colour changes of one shot as a table: every possible colour, changed by Photo Coach's own code.
const STEPS = 52; // 255 / 51 = 5, so every table entry is an exact colour
const every = (() => { const px = new Uint8ClampedArray(STEPS ** 3 * 4); for (let i = 0; i < STEPS ** 3; i++) { px[i * 4] = (i % STEPS) * 5; px[i * 4 + 1] = (Math.floor(i / STEPS) % STEPS) * 5; px[i * 4 + 2] = Math.floor(i / STEPS / STEPS) * 5; px[i * 4 + 3] = 255; } return px; })();
// Things that need a whole picture, not one colour, are done elsewhere or not at all.
const PICTURE_ONLY = { noise: 0, clarity: 0, texture: 0, sharpen: 0, skin: 0, sky: 0, vignette: 0, newSky: 0, glow: 0, grain: 0, spots: 0, eyes: 0, teeth: 0, underEye: 0, even: 0, shine: 0, redEye: 0, fringe: 0, backgroundBlur: 0, subjectLight: 0, backgroundLight: 0 };
export function colourTable(p, expert, cube, cubeAmount = 1) {
  const data = globalThis.Coach.render(every, STEPS, STEPS * STEPS, { ...p, ...PICTURE_ONLY, plain: true }, { expert });
  if (cube) for (let i = 0; i < data.length; i += 4) {
    const n = cube.size, at = [0, 1, 2].map((c) => (data[i + c] / 255) * (n - 1)), lo = at.map((v) => Math.min(n - 2, v | 0)), f = at.map((v, c) => v - lo[c]);
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += cube.data[3 * (((lo[2] + (k >> 2)) * n + lo[1] + ((k >> 1) & 1)) * n + lo[0] + (k & 1)) + c] * (k & 1 ? f[0] : 1 - f[0]) * (k & 2 ? f[1] : 1 - f[1]) * (k & 4 ? f[2] : 1 - f[2]);
      data[i + c] += (sum * 255 - data[i + c]) * cubeAmount;
    }
  }
  return { size: STEPS, data: new Uint8Array(data.buffer) };
}

// Draw one caption. style: 'clean' (white on a soft dark box) or 'bold' (big, the spoken word in colour). upright = phone format.
export function drawCaption(ctx, caption, time, { style, place = 0, scale = 1 }) {
  const { width: w, height: h } = ctx.canvas, upright = h > w, rtl = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(caption.text), bold = style === 'bold';
  ctx.clearRect(0, 0, w, h);
  const size = Math.round((upright ? w * 0.066 : h * 0.054) * (bold ? 1.2 : 1) * scale), most = w * (upright ? 0.78 : 0.8);
  ctx.font = `${bold ? 800 : 600} ${size}px system-ui, "Segoe UI", "Noto Sans", Arial, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.direction = rtl ? 'rtl' : 'ltr';
  const gap = ctx.measureText(' ').width, rows = [[]], text = (s) => (bold && !rtl ? s.toUpperCase() : s);
  const width = (row) => row.reduce((sum, p, i) => sum + p.w + (i && !p.glue ? gap : 0), 0);
  for (const word of caption.words) { const part = { ...word, text: text(word.text), w: ctx.measureText(text(word.text)).width }; if (rows.at(-1).length && width([...rows.at(-1), part]) > most) rows.push([]); rows.at(-1).push(part); }
  // Two short rows read better than one full and one nearly empty.
  if (rows.length === 2 && !rows[1].some((p) => p.glue)) while (rows[0].length > 1 && width([rows[0].at(-1), ...rows[1]]) < width(rows[0].slice(0, -1))) rows[1].unshift(rows[0].pop());
  // Phone apps cover the bottom quarter with buttons, so upright captions sit in the lower middle.
  const line = size * 1.28, middle = h * ((upright ? 0.7 : 0.88) - place / 100) - ((rows.length - 1) * line) / 2;
  rows.forEach((row, r) => {
    const long = width(row), y = middle + r * line;
    let x = rtl ? w / 2 + long / 2 : w / 2 - long / 2;
    if (!bold) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.roundRect(w / 2 - long / 2 - size * 0.4, y - line / 2, long + size * 0.8, line + 1, size * 0.2); ctx.fill(); }
    row.forEach((p, i) => {
      if (i && !p.glue) x += rtl ? -gap : gap;
      const left = rtl ? x - p.w : x;
      ctx.textAlign = 'left'; ctx.direction = rtl ? 'rtl' : 'ltr';
      const draw = rtl ? () => { ctx.textAlign = 'right'; ctx.fillText(p.text, left + p.w, y); } : () => ctx.fillText(p.text, left, y);
      if (bold) { ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.2; ctx.strokeStyle = '#000'; if (rtl) ctx.textAlign = 'right'; ctx.strokeText(p.text, rtl ? left + p.w : left, y); }
      ctx.fillStyle = bold && time >= p.from - 0.02 && time < (row[i + 1]?.from ?? p.to + 0.3) ? '#ffd60a' : '#fff';
      draw(); x += rtl ? -p.w : p.w;
    });
  });
}
// The title at the start, on top of what is already drawn. seen = 0 to 1.
export function drawTitle(ctx, title, seen) {
  const { width: w, height: h } = ctx.canvas, most = w * 0.84, font = (size) => `800 ${Math.round(size)}px system-ui, "Segoe UI", "Noto Sans", Arial, sans-serif`;
  let size = Math.min(w, h) * 0.13, rows;
  // Smaller until it fits in three rows.
  for (;; size *= 0.9) {
    ctx.font = font(size); rows = [''];
    for (const word of title.trim().split(/\s+/)) if (rows.at(-1) && ctx.measureText(rows.at(-1) + ' ' + word).width > most) rows.push(word); else rows[rows.length - 1] += (rows.at(-1) && ' ') + word;
    if ((rows.length <= 3 && rows.every((r) => ctx.measureText(r).width <= most)) || size < 12) break;
  }
  ctx.save(); ctx.globalAlpha = seen; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'inherit';
  ctx.shadowColor = 'rgba(0,0,0,.75)'; ctx.shadowBlur = size * 0.35; ctx.fillStyle = '#fff';
  rows.forEach((row, i) => { const y = h * 0.42 + (i - (rows.length - 1) / 2) * size * 1.15; ctx.fillText(row, w / 2, y); ctx.fillText(row, w / 2, y); });
  ctx.restore();
}
// Changes when the picture of the caption has to be drawn again.
export const captionKey = (caption, time, style) => (style === 'bold' ? caption.words.findLastIndex((w) => time >= w.from - 0.02) : 0);
