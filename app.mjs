// The page: opens a video, has it looked at and listened to, decides what to change, shows it and saves it.
import * as MB from 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs';
import { greyLevels, movement, colours, unlike, shotStarts, steady, usefulPart, evenLight, framing, STILL } from './motion.mjs';
import { RATE, finish, speech, cutSound, wav, loudness } from './sound.mjs';
import { tidyWords, toCaptions, retext, withoutPauses, newTime, lengthOf, toSrt, readCube } from './captions.mjs';
import { painter, colourTable, drawCaption, captionKey } from './picture.mjs';
import { faceFinder, sceneFinder, soundKind } from './see.mjs';

const $ = (id) => document.getElementById(id), { Coach, Autopilot, Expert } = globalThis;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const LOOKS = {
  Natural: {}, Gentle: {}, Professional: {}, Styled: {},
  Cinematic: { grade: 45, contrast: 16, vignette: 25, vibrance: -6 },
  Warm: { grade: 25, shadowColor: '#4a3524', highlightColor: '#ffe2b0', temp: 6 },
  Film: { curve0: 14, curve4: -8, grain: 30, vibrance: -10, midGrade: 25, midColor: '#8a8270' },
  'Black and white': { bw: 100, bwBlue: -25, bwYellow: 12, contrast: 22 },
};
const LANGUAGES = { ar: 'Arabic', bn: 'Bengali', zh: 'Chinese', nl: 'Dutch', en: 'English', fr: 'French', de: 'German', el: 'Greek', he: 'Hebrew', hi: 'Hindi', id: 'Indonesian', it: 'Italian', ja: 'Japanese', ko: 'Korean', ms: 'Malay', fa: 'Persian', pl: 'Polish', pt: 'Portuguese', pa: 'Punjabi', ro: 'Romanian', ru: 'Russian', es: 'Spanish', sw: 'Swahili', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese' };
const START = { look: 'Natural', amount: 100, bright: 0, warm: 0, contrast: 0, vivid: 0, grainless: 0, sharp: 30, cubeAmount: 100, style: '', language: '', quality: 'auto', english: false, letters: 100, place: 0, voice: 100, louder: true, musicLevel: 50, steady: true, shape: '', pauses: false, from: 0, to: 0, size: '' };

let v = null, s = { ...START }, turn = 0, stage, before = false, extras = {};
const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }), sound = new Audio(), words = document.createElement('canvas');
const say = (text, part) => { $('status').textContent = text; $('progress').hidden = part == null; if (part != null) $('progress').value = part; };

// ---- Work done beside the page.
let helper, jobs = new Map(), count = 0;
function ask(job, x, options, progress = () => {}) {
  helper ??= Object.assign(new Worker('voice.mjs', { type: 'module' }), {
    onmessage: ({ data }) => { const j = jobs.get(data.id); if (data.part != null) j.progress(data.part, data.text); else { jobs.delete(data.id); if (data.error) j.no(new Error(data.error)); else j.yes(data.result); } },
    onerror: (e) => { for (const j of jobs.values()) j.no(new Error(e.message || 'The helper stopped.')); jobs.clear(); helper = null; },
  });
  return new Promise((yes, no) => { jobs.set(++count, { yes, no, progress }); helper.postMessage({ id: count, job, x, options }); });
}

// ---- Opening.
async function open(file) {
  const mine = ++turn, stale = () => mine !== turn;
  pause(); $('work').hidden = true; say('Opening the video…');
  const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) }), next = { file, input, frames: [], moves: [], thumbs: [], faces: [], notes: [] };
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('There is no picture in this file.');
    if (!(await track.canDecode())) throw new Error(`This browser cannot open this kind of video (${await track.getCodec()}). Try Chrome or Edge on a newer computer. On an iPhone, Settings > Camera > Formats > Most Compatible makes videos that open everywhere.`);
    Object.assign(next, { track, w: await track.getDisplayWidth(), h: await track.getDisplayHeight(), duration: await track.computeDuration(), audio: await input.getPrimaryAudioTrack() });
    if (stale()) return;
    await look(next, stale);
    if (stale()) return;
  } catch (error) { if (!stale()) { console.error(error); say(/browser|picture/.test(error.message) ? error.message : /format/.test(error.message) ? 'This is not a video that can be opened here. MP4, MOV, MKV and WebM work.' : 'This video could not be opened. ' + error.message); } return; }
  v = next; s = { ...START, language: s.language, quality: s.quality }; extras = {}; $('noCube').hidden = $('noMusic').hidden = true;
  await decide(); if (stale()) return;
  URL.revokeObjectURL(video.src); video.src = URL.createObjectURL(file);
  $('work').hidden = false; sync(); steps();
  await new Promise((r) => { video.onloadeddata = r; setTimeout(r, 4000); });
  video.currentTime = s.from + 0.01;
  // Sound and captions follow while the picture can already be watched.
  v.sound = hear(v, stale).catch((error) => { console.error(error); if (!stale()) v.notes.push(['The sound was left as it was', 'It could not be read. ' + error.message]); });
  await v.sound; if (stale()) return;
  await mix(); steps(); sync();
  if (v.kind === 'voice') await caption(stale); else say('');
  if (!stale()) { steps(); sync(); redraw(); }
}

// Go through the whole video once, small, and measure every frame.
async function look(n, stale) {
  const W = 256, H = Math.max(2, Math.round((W * n.h) / n.w)), tall = n.h > n.w, small = new OffscreenCanvas(tall ? 144 : W, tall ? Math.round((144 * n.h) / n.w) : H), ctx = small.getContext('2d', { willReadFrequently: true });
  const big = new OffscreenCanvas(tall ? 270 : 384, Math.round((tall ? 270 : 384) * n.h / n.w)), bctx = big.getContext('2d', { willReadFrequently: true }), close = new OffscreenCanvas(256, 144), cctx = close.getContext('2d', { willReadFrequently: true });
  const find = await faceFinder().catch((e) => (console.error(e), null)), sink = new MB.VideoSampleSink(n.track), every = Math.max(0.5, n.duration / 120), jumps = [];
  let last, hist, thumbAt = -9, faceAt = -9, drawn = 0;
  for await (const f of sink.samples()) {
    if (stale()) { f.close(); return; }
    const t = f.timestamp;
    f.draw(ctx, 0, 0, small.width, small.height);
    const px = ctx.getImageData(0, 0, small.width, small.height).data, levels = greyLevels(px, small.width, small.height), h = colours(px);
    const jump = hist ? unlike(hist, h) : 0, move = last ? movement(last, levels) : null;
    let light = 0; const top = levels.at(-1).d; for (const p of top) light += p / top.length;
    jumps.push(jump); n.moves.push(jump > 0.4 ? null : move); n.frames.push({ t, light, move: move ? Math.hypot(move.x, move.y) : 0 });
    if (t - thumbAt >= every || jump > 0.3) {
      thumbAt = t; f.draw(bctx, 0, 0, big.width, big.height);
      f.draw(cctx, (256 - n.w) / 2, (144 - n.h) / 2, n.w, n.h); // a piece at its real size, to measure grain
      n.thumbs.push({ i: jumps.length - 1, t, px: bctx.getImageData(0, 0, big.width, big.height).data, w: big.width, h: big.height, noise: Coach.noiseLevel(cctx.getImageData(0, 0, 256, 144).data, 256, 144) });
    }
    if (find && t - faceAt >= 0.4) { faceAt = t; const list = find(small); if (list[0]) n.faces.push({ t, ...list[0], count: list.length }); }
    last = levels; hist = h; f.close();
    if (performance.now() - drawn > 200) { drawn = performance.now(); say('Looking at every frame…', Math.min(1, t / n.duration)); await new Promise((r) => setTimeout(r)); }
  }
  if (n.frames.length < 2) throw new Error('This video has no frames that can be read.');
  n.times = n.frames.map((f) => f.t); n.duration = Math.max(n.duration, n.times.at(-1) + 0.02); n.fps = (n.times.length - 1) / (n.times.at(-1) - n.times[0]);
  n.starts = shotStarts(jumps, n.fps);
}

// Decide colours, steadying and cuts from the measurements.
async function decide() {
  say('Choosing colours…');
  v.steady = steady(v.moves, v.starts, v.fps, v.h / v.w); v.even = evenLight(v.frames.map((f) => f.light), v.starts); v.aim = framing(v.faces, v.times, v.starts);
  [s.from, s.to] = usefulPart(v.frames, v.duration); v.trimmed = [s.from, v.duration - s.to];
  const scene = await sceneFinder().catch((e) => (console.error(e), null)), weights = await (v.weights ??= fetch('expert.bin').then((r) => r.arrayBuffer()).then((b) => new Float32Array(b))).catch(() => null);
  v.shots = [];
  for (const [n, from] of v.starts.entries()) {
    const to = v.starts[n + 1] ?? v.times.length, inside = v.thumbs.filter((t) => t.i >= from && t.i < to), pool = inside.length ? inside : [v.thumbs.reduce((a, b) => (Math.abs(b.i - from) < Math.abs(a.i - from) ? b : a))];
    const picks = [...new Set((v.starts.length > 8 ? [0.5] : [0.2, 0.5, 0.8]).map((k) => pool[Math.min(pool.length - 1, Math.floor(pool.length * k))]))], mid = picks[picks.length >> 1];
    const canvas = Object.assign(new OffscreenCanvas(mid.w, mid.h)); canvas.getContext('2d').putImageData(new ImageData(mid.px, mid.w, mid.h), 0, 0);
    const seen = v.faces.filter((f) => f.t >= v.times[from] && f.t <= v.times[to - 1]), people = seen.length ? seen.slice(0, 1).flatMap((f) => Array(f.count).fill({ label: 'person', w: f.size * 3, h: f.size * 3 })) : [];
    // A face in most of the shot means the shot is about that person, whatever stands behind them.
    const about = seen.length * 0.4 > (v.times[to - 1] - v.times[from]) * 0.6 && seen[0].size > 0.05;
    const kind = about ? (seen[0].count > 2 ? 'group' : 'portrait') : scene ? Autopilot.sceneKind(await scene(canvas), Coach.stats(mid.px, mid.w, mid.h).sat, people) : 'other';
    const expert = weights && Expert.table(mid.px, mid.w, mid.h, weights), runs = picks.map((t) => Autopilot.versions(t.px, t.w, t.h, { kind }, expert)), noise = picks.reduce((a, t) => a + t.noise, 0) / picks.length;
    const plans = {};
    for (const { name } of runs[0].list) plans[name] = average(runs.map((r) => r.list.find((x) => x.name === name).p));
    const pick = runs[runs.length >> 1].list[Autopilot.choose(runs[runs.length >> 1].list)];
    v.shots.push({ from, to, kind, expert, plans, noise, auto: pick.name, why: pick.why, length: to - from });
    if (kind === 'portrait' && seen.length) for (const p of Object.values(plans)) lightFace(p, mid, seen.reduce((a, b) => (Math.abs(b.t - mid.t) < Math.abs(a.t - mid.t) ? b : a)), expert);
    await new Promise((r) => setTimeout(r));
  }
  const noise = v.shots.reduce((a, x) => a + x.noise * x.length, 0) / v.times.length;
  s.grainless = noise > 4.5 ? Math.round(clamp((noise - 3) * 8, 15, 75)) : 0; s.sharp = s.grainless > 30 ? 15 : 30;
  const main = v.shots.reduce((a, b) => (b.length > a.length ? b : a)); s.look = main.auto === 'Gentle' ? 'Gentle' : 'Natural';
}
// In a video of a person the face decides how bright it should be, not the wall behind.
function lightFace(p, frame, face, expert) {
  const { w, h } = frame, box = Math.round(face.size * w * 0.6), x = clamp(Math.round(face.x * w - box / 2), 0, w - box), y = clamp(Math.round(face.y * h - box / 2), 0, Math.max(0, h - box)), high = Math.min(box, h - y), px = new Uint8ClampedArray(box * high * 4);
  if (box < 4) return;
  for (let r = 0; r < high; r++) px.set(frame.px.subarray(((y + r) * w + x) * 4, ((y + r) * w + x + box) * 4), r * box * 4);
  const out = Coach.render(px, box, high, { ...p, plain: true }, { expert }), light = []; for (let i = 0; i < out.length; i += 4) light.push(0.21 * out[i] + 0.72 * out[i + 1] + 0.07 * out[i + 2]);
  const now = light.sort((a, b) => a - b)[light.length >> 1], goal = Math.min(105, now * 1.4);
  if (now > 8 && goal - now > 6) p.gamma = Math.min(2.4, (p.gamma * Math.log(now / 255)) / Math.log(goal / 255));
}
// One setting for the whole shot, so colours do not wander while it plays.
const average = (list) => Object.fromEntries(Object.entries(list[0]).map(([k, first]) => [k, typeof first === 'number' ? list.reduce((a, p) => a + p[k], 0) / list.length : first]));

// ---- Sound.
async function readSound(track, seconds) {
  const channels = Math.min(2, await track.getNumberOfChannels()), rate = await track.getSampleRate(), whole = Array.from({ length: channels }, () => new Float32Array(Math.ceil(seconds * rate)));
  for await (const { buffer, timestamp } of new MB.AudioBufferSink(track).buffers()) whole.forEach((x, c) => { let from = Math.round(timestamp * rate), part = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)); if (from < 0) { part = part.subarray(-from); from = 0; } if (from < x.length) x.set(part.subarray(0, x.length - from), from); });
  return rate === RATE ? whole : resample(whole, rate, RATE);
}
async function resample(channels, from, to) {
  const room = new OfflineAudioContext(channels.length, Math.max(1, Math.round((channels[0].length * to) / from)), to), buffer = room.createBuffer(channels.length, channels[0].length, from), source = room.createBufferSource();
  channels.forEach((x, c) => buffer.copyToChannel(x, c)); source.buffer = buffer; source.connect(room.destination); source.start();
  const out = await room.startRendering();
  return channels.map((_, c) => out.getChannelData(c));
}
const middle = (channels) => (channels.length === 1 ? channels[0] : channels[0].map((a, i) => (a + channels[1][i]) / 2));

async function hear(n, stale) {
  if (!n.audio || !(await n.audio.canDecode())) { n.kind = 'none'; if (n.audio) throw new Error('The browser does not know this kind of sound.'); return; }
  say('Listening to the sound…', 0);
  n.original = await readSound(n.audio, n.duration);
  if (loudness(n.original) < -65) { n.kind = 'none'; n.original = null; n.notes.push(['No sound', 'The sound track is silent.']); return; }
  const mono = middle(n.original), found = await soundKind(mono, RATE).catch((e) => (console.error(e), { speech: 1, music: 0 }));
  if (stale()) return;
  n.heard = found;
  // Cleaning removes everything that is not a voice, so it is only for videos where somebody speaks.
  n.kind = found.speech > 0.15 ? 'voice' : 'other';
  if (n.kind !== 'voice') return;
  n.clean = await ask('clean', mono.slice(), {}, (part) => !stale() && say('Cleaning the voice…', part));
  Object.assign(n, speech(n.clean));
  if (n.share < 0.15 && !n.faces.length) { passersBy(n); return; }
  const quiet = (x) => { let sum = 0, k = 0; n.on.forEach((o, i) => { if (!o) for (let j = i * 960; j < (i + 1) * 960 && j < x.length; j += 4) { sum += x[j] ** 2; k++; } }); return k > 2400 ? 10 * Math.log10(sum / k + 1e-12) : null; };
  const a = quiet(mono), b = quiet(n.clean); n.noise = a == null ? null : [a, b];
  // Music that belongs to the video would be thinned out too, so then more of the original stays.
  s.voice = found.music > 0.3 ? 40 : 100;
  // Someone talking to the camera in one go: long silences are dead time. Elsewhere they may show something.
  const saved = lengthOf([[s.from, s.to]]) - lengthOf(withoutPauses(n.pauses, s.from, s.to));
  s.pauses = saved > 0.8 && n.starts.length === 1 && n.share > 0.5 && n.faces.length * 0.4 > n.duration * 0.5;
}
// Voices in the distance belong to the street sound: cleaning would remove the street, and captions would be guesses.
function passersBy(n) { n.kind = 'other'; n.clean = n.on = n.pauses = null; s.pauses = false; }
async function mix() {
  if (!v) return;
  if (!v.original && !extras.music) { v.mixed = null; return; }
  const base = v.original ?? [new Float32Array(Math.ceil(v.duration * RATE))];
  if (v.original && !s.louder && !extras.music && !(v.clean && s.voice)) v.mixed = v.original;
  else { const r = finish(base, { clean: v.clean, on: v.on, kind: v.kind, strength: s.voice / 100, music: extras.music, musicLevel: s.musicLevel / 100, goal: s.louder ? -14 : Math.max(-40, loudness(base)) }); v.mixed = r.channels; v.loud = [r.before, r.after]; }
  const at = sound.currentTime; URL.revokeObjectURL(sound.src); sound.src = URL.createObjectURL(new Blob([wav(before && v.original ? v.original : v.mixed)], { type: 'audio/wav' })); sound.currentTime = at || video.currentTime;
}

async function caption(stale = () => false) {
  if (v.kind !== 'voice') { say('No speech was found, so there is nothing to write down.'); return; }
  const n = v, first = n.on.indexOf(1) / 50;
  try {
    say('Writing captions…', 0); // from the original sound: cleaning helps ears, but the speech AI understood it less well
    const mono = middle(n.original), top = mono.reduce((a, b) => Math.max(a, Math.abs(b)), 1e-3), [x] = await resample([mono.map((a) => (a * 0.8) / top)], RATE, 16000), { language, sure, words: heard } = await ask('write', x, { size: s.quality, language: s.language, english: s.english, talkFrom: Math.max(0, first - 0.3), quiet: n.pauses.filter(([a, b]) => b - a > 2.5) }, (part, text) => !stale() && say(text + '…', part));
    if (stale() || n !== v) return;
    if (sure < 0.6 && !s.language) { passersBy(n); await mix(); say(''); return; }
    const active = (a, b) => { let c = 0; for (let i = Math.max(0, Math.floor(a * 50)); i < b * 50; i++) c += n.on[i] ?? 0; return c >= 3; };
    n.words = tidyWords(heard, active); n.language = language; if (!s.style && n.words.length > 1) s.style = 'clean';
    regroup(); say('');
  } catch (error) { console.error(error); if (!stale()) { n.notes.push(['No captions', 'The speech AI did not load. ' + error.message]); say(''); } }
}
function regroup() { if (v?.words) { v.captions = toCaptions(v.words, { letters: cut().out[0] < cut().out[1] ? 26 : 42 }); lines(); } }

// ---- What a moment of the video looks like.
function cut() { // the part of the frame that is shown, and the size of the finished video
  const wish = +s.shape || v.w / v.h, now = v.w / v.h, part = !s.shape ? [1, 1] : wish < now ? [wish / now, 1] : [1, now / wish];
  let w = v.w * part[0], h = v.h * part[1];
  if (s.shape && Math.min(w, h) < 1080 && Math.min(v.w, v.h) >= 720) { const k = (Math.min(v.w, v.h) >= 1080 ? 1080 : 720) / Math.min(w, h); w *= Math.max(1, k); h *= Math.max(1, k); } // apps expect full size
  if (s.size) { const k = Math.min(1, +s.size / Math.min(w, h)); w *= k; h *= k; }
  return { part, out: [Math.round(w / 2) * 2, Math.round(h / 2) * 2] };
}
const keep = () => (s.pauses && v.pauses ? withoutPauses(v.pauses, s.from, s.to) : [[s.from, s.to]]);
function frameAt(t) { let lo = 0, hi = v.times.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (v.times[m] <= t + 0.004) lo = m; else hi = m - 1; } return lo; }
function settings(shot) {
  const own = LOOKS[s.look], base = shot.plans[['Gentle', 'Professional', 'Styled'].includes(s.look) ? s.look : 'Natural'], p = { ...base }, zero = Coach.defaults(), k = s.amount / 100;
  for (const [key, val] of Object.entries(own)) p[key] = typeof val === 'number' && !key.startsWith('bw') && !key.startsWith('curve') ? p[key] + val : val;
  for (const key in zero) if (typeof zero[key] === 'number') p[key] = zero[key] + (p[key] - zero[key]) * k;
  p.gamma = clamp(p.gamma * 2 ** (s.bright / 60), 0.3, 3.5); p.temp += s.warm; p.contrast += s.contrast; p.vibrance += s.vivid * 0.6; p.saturation += s.vivid * 0.4;
  p.black = clamp(p.black, 0, 120); p.white = clamp(p.white, 130, 255); p.expert = clamp(p.expert, 0, 100); p.bw = clamp(p.bw, 0, 100);
  return p;
}
const keyOf = () => [s.look, s.amount, s.bright, s.warm, s.contrast, s.vivid, extras.cube ? extras.cubeName + s.cubeAmount : ''].join();
function tableOf(shot) { const key = keyOf(); if (shot.key !== key) { shot.key = key; shot.p = settings(shot); shot.table = colourTable(shot.p, shot.expert, extras.cube, s.cubeAmount / 100); } return shot.table; }

function lookAt(t, parts, size, ink) {
  const i = frameAt(t), shot = v.shots.findLast((x) => x.from <= i), still = v.steady.shots.findLast((x) => x.from <= i), { part } = cut(), table = tableOf(shot), { p } = shot;
  const n = parts.findIndex(([a, b]) => t >= a - 0.001 && t <= b), jump = parts.length > 1 && n % 2 ? 1.07 : 1; // every second piece a little closer hides the cut
  const room = [(1 - part[0]) / 2], c = s.style && v.captions?.find((x) => t >= x.from && t < x.to && x.words.length);
  let captions;
  if (c) {
    const key = [v.captions.indexOf(c), c.text, captionKey(c, t, s.style), s.style, s.letters, s.place, size].join('|');
    if (ink.key !== key) { if (ink.canvas.width !== size[0] || ink.canvas.height !== size[1]) [ink.canvas.width, ink.canvas.height] = size; drawCaption(ink.canvas.getContext('2d'), c, t, { style: s.style, place: s.place, scale: s.letters / 100 }); ink.key = key; }
    captions = ink;
  }
  return { time: t, fresh: i === shot.from, move: s.steady ? v.steady.fix[i] : STILL, zoom: (s.steady ? still.zoom : 1) * jump, x: clamp(v.aim[i] - 0.5, -room[0], room[0]), cut: part, light: v.even.gain[i], clean: s.grainless / 100, table,
    sharp: s.sharp / 45 + (clamp(p.clarity, 0, 40) + clamp(p.sharpen, 0, 40)) / 250, corners: p.vignette / 100, grain: p.grain / 100, captions };
}

// ---- Watching.
function redraw() {
  if (!v || video.readyState < 2) return;
  const { out } = cut(), [w, h] = before ? [v.w, v.h] : out, k = Math.min(1, 960 / Math.max(w, h)), size = [Math.round(w * k), Math.round(h * k)], t = v.shown ?? video.currentTime;
  stage ??= { paint: painter($('view')), ink: { canvas: words } };
  stage.paint.resize(...size);
  stage.paint.draw(video, v.w, v.h, before ? { time: t } : lookAt(t, keep(), size, stage.ink));
  $('seek').value = t; $('clock').textContent = `${clock(t)} / ${clock(v.duration)}`;
}
function tick(_, info) {
  if (v) {
    v.shown = info.mediaTime;
    if (!video.paused && !before) {
      const parts = keep(), next = parts.find(([, b]) => info.mediaTime < b - 0.02);
      if (!next) { pause(); video.currentTime = parts[0][0]; } else if (info.mediaTime < next[0] - 0.05) { video.currentTime = next[0]; sound.currentTime = next[0]; stage?.paint.jump(); }
    }
    if (!video.paused && Math.abs(sound.currentTime - info.mediaTime) > 0.12 && sound.readyState > 1 && !video.seeking) sound.currentTime = info.mediaTime;
    redraw();
  }
  video.requestVideoFrameCallback(tick);
}
video.requestVideoFrameCallback?.(tick);
function pause() { video.pause(); sound.pause(); $('play').textContent = 'Play'; }
$('play').onclick = async () => {
  if (!video.paused) return pause();
  if (video.currentTime >= s.to - 0.1) video.currentTime = s.from;
  sound.currentTime = video.currentTime; $('play').textContent = 'Pause';
  await video.play().catch(pause); if (v.mixed || (before && v.original)) sound.play().catch(() => {});
};
video.onended = pause;
$('seek').oninput = () => { v.shown = null; video.currentTime = +$('seek').value; sound.currentTime = video.currentTime; stage?.paint.jump(); };
$('before').onclick = async () => { before = !before; $('before').setAttribute('aria-pressed', before); $('before').textContent = before ? 'Show the edited video' : 'Show the original'; const on = !video.paused; stage?.paint.jump(); redraw(); await mix(); if (on) sound.play().catch(() => {}); };

// ---- Controls.
$('language').append(...Object.entries(LANGUAGES).map(([k, name]) => new Option(name, k)));
$('looks').append(...Object.keys(LOOKS).map((name) => Object.assign(document.createElement('button'), { textContent: name, onclick: () => { s.look = name; sync(); redraw(); steps(); } })));
const SOUND = ['voice', 'louder', 'musicLevel'], WORDS = ['language', 'quality', 'english'];
for (const id of ['amount', 'bright', 'warm', 'contrast', 'vivid', 'grainless', 'sharp', 'cubeAmount', 'style', 'language', 'quality', 'english', 'letters', 'place', 'voice', 'louder', 'musicLevel', 'steady', 'shape', 'pauses', 'from', 'to', 'size']) {
  const el = $(id), read = () => (el.type === 'checkbox' ? el.checked : ['range', 'number'].includes(el.type) ? +el.value : el.value);
  el.oninput = () => { s[id] = read(); if (el.nextElementSibling?.tagName === 'OUTPUT') el.nextElementSibling.value = s[id]; if (!SOUND.includes(id) && !WORDS.includes(id)) redraw(); };
  el.onchange = async () => {
    s[id] = read();
    if (id === 'from' || id === 'to') { s.from = clamp(s.from, 0, v.duration - 0.3); s.to = clamp(s.to || v.duration, s.from + 0.3, v.duration); }
    if (id === 'shape') regroup();
    sync(); steps();
    if (SOUND.includes(id)) { await mix(); steps(); }
    if (WORDS.includes(id) && v.words) { const mine = turn; await caption(() => mine !== turn); sync(); }
    redraw();
  };
}
function sync() {
  for (const id in s) { const el = $(id); if (!el) continue; if (el.type === 'checkbox') el.checked = s[id]; else el.value = ['from', 'to'].includes(id) ? s[id].toFixed(1) : s[id]; if (el.nextElementSibling?.tagName === 'OUTPUT') el.nextElementSibling.value = s[id]; }
  for (const b of $('looks').children) b.setAttribute('aria-pressed', b.textContent === s.look);
  $('seek').max = v.duration; $('voice').disabled = !v.clean; $('srt').disabled = !v.captions?.length;
  const parts = v.pauses ? withoutPauses(v.pauses, s.from, s.to) : [[s.from, s.to]], gone = s.to - s.from - lengthOf(parts);
  $('pauses').disabled = gone < 0.3; $('pauseText').textContent = v.pauses ? (gone < 0.3 ? '(there are none)' : `(saves ${gone.toFixed(1)} seconds)`) : '';
}
function lines() {
  $('lines').replaceChildren(...v.captions.map((c, i) => {
    const label = document.createElement('label'), input = Object.assign(document.createElement('input'), { type: 'text', value: c.text, dir: 'auto' });
    input.onfocus = () => { v.shown = null; pause(); video.currentTime = c.from + 0.05; };
    input.onchange = () => { v.captions[i] = retext(v.captions[i], input.value); redraw(); };
    label.append(clock(c.from), input); return label;
  }));
}
$('srt').onclick = () => give(new Blob([toSrt(v.captions.filter((c) => c.words.length), keep())], { type: 'text/plain' }), '.srt');
$('cube').onchange = async () => { const [file] = $('cube').files; $('cube').value = ''; if (!file) return; try { extras.cube = readCube(await file.text()); extras.cubeName = file.name + performance.now(); $('noCube').hidden = false; say(''); redraw(); } catch (error) { say(error.message); } };
$('noCube').onclick = () => { extras.cube = null; $('noCube').hidden = true; redraw(); };
$('music').onchange = async () => {
  const [file] = $('music').files; $('music').value = ''; if (!file) return;
  try { const room = new OfflineAudioContext(2, 1, RATE), b = await room.decodeAudioData(await file.arrayBuffer()); extras.music = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c)); $('noMusic').hidden = false; say(''); await mix(); } catch { say('This music file could not be opened.'); }
};
$('noMusic').onclick = async () => { extras.music = null; $('noMusic').hidden = true; await mix(); };

// What was done, in plain words.
function steps() {
  const list = [], shaky = v.steady.shots.filter((x) => x.steady), main = v.shots.reduce((a, b) => (b.length > a.length ? b : a)), short = (t) => t.toFixed(1).replace('.0', '');
  if (s.steady && shaky.length) list.push(['Steadied the picture', `${v.starts.length > 1 ? `${shaky.length} of ${v.starts.length} shots were shaky.` : 'The camera was shaky.'} The edges are cropped by up to ${Math.round((Math.max(...shaky.map((x) => x.zoom)) - 1) * 100)}% to do this.`]);
  else if (!shaky.length) list.push(['Left the camera movement alone', 'It is steady already.']);
  if (s.amount) { const kinds = main.why.filter(([t, , keys]) => !['clarity', 'noise', 'subjectLight', 'skin'].some((k) => keys?.includes(k)) && !/^(Finishing|Cleaned up grain|Retouched)/.test(t)); for (const [title, why] of kinds) list.push([title, why]); if (v.starts.length > 1) list.push([`Coloured ${v.starts.length} shots one by one`, 'Each shot has its own light, but keeps the same colours from start to end.']); }
  if (v.even.flicker) list.push(['Evened out flickering light', 'Some lamps flicker faster than the eye sees, but a camera notices.']);
  if (s.grainless) list.push(['Cleaned up grain', 'Speckles, usually from low light, were averaged away over several frames.']);
  if (v.clean && s.voice) list.push(['Cleaned the voice', v.noise && v.noise[0] - v.noise[1] > 3 && v.noise[0] > -65 ? `Background noise is about ${Math.round(Math.min(23, v.noise[0] - v.noise[1]) * s.voice / 100)} dB quieter.` : 'There was little noise to remove.']);
  if (v.loud && s.louder && Number.isFinite(v.loud[0])) list.push(['Set the volume', `From ${Math.round(v.loud[0])} to ${Math.round(v.loud[1])} LUFS. YouTube, TikTok and Instagram play at about −14.`]);
  if (v.kind === 'other') list.push(['Kept the natural sound', 'Hardly any speech was heard, so nothing was filtered out.']);
  if (v.captions?.length && s.style) list.push(['Wrote captions', `Language: ${LANGUAGES[v.language] ?? v.language}${s.english ? ', translated to English' : ''}. Please read them once; names are often wrong.`]);
  if (v.trimmed[0] > 0.1 || v.trimmed[1] > 0.1) list.push(['Cut a useless start or end', `${short(v.trimmed[0])} s at the start and ${short(v.trimmed[1])} s at the end were black or the phone was being moved.`]);
  if (s.pauses) list.push(['Cut out long pauses', $('pauseText').textContent.replace(/[()]/g, '')]);
  list.push(...v.notes);
  $('steps').replaceChildren(...list.map(([a, b]) => { const li = document.createElement('li'), small = document.createElement('small'); small.textContent = b; li.append(a, small); return li; }));
}

// ---- Saving.
function give(blob, ending) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: v.file.name.replace(/\.\w+$/, '') + ending }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
let stopping = false;
$('stop').onclick = () => { stopping = true; };
$('save').onclick = async () => {
  if (before) $('before').click();
  pause(); stopping = false; $('save').disabled = true; $('stop').hidden = false;
  const n = v, awake = await navigator.wakeLock?.request('screen').catch(() => null);
  let output;
  try {
    const parts = keep(), { out } = cut(), [width, height] = out, canvas = new OffscreenCanvas(width, height), paint = painter(canvas), ink = { canvas: new OffscreenCanvas(width, height) }, total = lengthOf(parts);
    const quality = new MB.Quality({ bitrate: Math.round(clamp(width * height * Math.min(60, n.fps) * 0.13, 2e6, 45e6)) }), format = new MB.Mp4OutputFormat({ fastStart: 'in-memory' });
    const codec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, quality });
    if (!codec) throw new Error('This browser cannot save video. Please use a new version of Chrome or Edge.');
    output = new MB.Output({ format, target: new MB.BufferTarget() });
    const pictures = new MB.CanvasSource(canvas, { codec, quality }), mixed = n.mixed && cutSound(n.mixed, parts), config = { numberOfChannels: mixed?.length, sampleRate: RATE };
    output.addVideoTrack(pictures);
    let track, soundAt = 0;
    if (mixed) {
      if (!(await MB.canEncodeAudio('aac', config))) (await import('https://cdn.jsdelivr.net/npm/@mediabunny/aac-encoder@1.66.8/+esm')).registerAacEncoder();
      track = new MB.AudioBufferSource({ codec: 'aac', quality: new MB.Quality({ bitrate: 192000 }) }); output.addAudioTrack(track);
    }
    // A second at a time, next to the pictures, so little has to be kept in memory.
    const addSound = async (upto) => { while (track && soundAt < mixed[0].length && soundAt < upto * RATE) { const size = Math.min(RATE, mixed[0].length - soundAt), b = new AudioBuffer({ length: size, numberOfChannels: mixed.length, sampleRate: RATE }); mixed.forEach((x, c) => b.copyToChannel(x.subarray(soundAt, soundAt + size), c)); await track.add(b); soundAt += size; } };
    await output.start();
    const upright = new OffscreenCanvas(n.w, n.h), ctx = upright.getContext('2d'), sink = new MB.VideoSampleSink(n.track), started = performance.now();
    let last = -1, shown = 0;
    for (const [a, b] of parts) {
      paint.resize(width, height); paint.jump();
      for await (const f of sink.samples(a, b)) {
        const t = Math.max(a, f.timestamp), at = newTime(parts, t), long = f.duration || 1 / n.fps;
        if (stopping || v !== n) { f.close(); await output.cancel(); say('Stopped. Nothing was saved.'); return; }
        if (at == null || at <= last || at >= total) { f.close(); continue; }
        f.draw(ctx, 0, 0, n.w, n.h); f.close();
        paint.draw(upright, n.w, n.h, lookAt(t, parts, out, ink));
        await pictures.add(at, Math.min(long, total - at)); last = at; await addSound(at + 1);
        if (performance.now() - shown > 250) { shown = performance.now(); if (shown - started < 1500) continue; const left = ((shown - started) / 1000 / Math.max(0.05, at)) * (total - at); say(`Saving… about ${left > 90 ? Math.round(left / 60) + ' minutes' : Math.max(1, Math.round(left)) + ' seconds'} left`, at / total); await new Promise((r) => setTimeout(r)); }
      }
    }
    await addSound(Infinity); pictures.close(); track?.close(); say('Finishing the file…', 1); await output.finalize();
    give(new Blob([output.target.buffer], { type: 'video/mp4' }), '-edited.mp4'); say(`Saved. ${clock(total)} long, ${(output.target.buffer.byteLength / 1e6).toFixed(1)} MB.`);
  } catch (error) { console.error(error); await output?.cancel().catch(() => {}); say('Saving did not work. ' + error.message); } finally { $('save').disabled = false; $('stop').hidden = true; awake?.release(); }
};

$('file').onchange = () => { const [file] = $('file').files; $('file').value = ''; if (file) open(file); };
$('drop').ondragover = (e) => { e.preventDefault(); $('drop').classList.add('over'); }; $('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = (e) => { e.preventDefault(); $('drop').classList.remove('over'); const [file] = e.dataTransfer.files; if (file) open(file); };
if (!globalThis.VideoDecoder || !globalThis.VideoEncoder) say('This browser cannot edit video. Please use a new version of Chrome or Edge.');
// The very first visit is without the helper that lets the AI use several processor cores, so open the page once more, unless somebody already began.
navigator.serviceWorker?.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
  if (crossOriginIsolated || turn || sessionStorage.videoAgain) return;
  sessionStorage.videoAgain = 1; location.reload();
}).catch(() => {});
globalThis.videoCoach = () => ({ v, s, extras }); // for looking inside from the browser's console
