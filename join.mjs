// Puts several clips (and photos) one after the other into one video, which is then edited like any other.
import * as MB from 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs';
import { RATE, loudness } from './sound.mjs';

const PHOTO = 4; // seconds a photo is shown
export const isPhoto = (file) => /^image\//.test(file.type) || /\.(jpe?g|png|webp|avif)$/i.test(file.name);

// When the clips were filmed, if every one of them says so; otherwise by name, with 2 before 10. Phones number their files.
export function inOrder(list) {
  const dated = list.every((c) => c.date) && new Set(list.map((c) => c.date)).size === list.length;
  return [...list].sort((a, b) => (dated ? a.date - b.date : a.file.name.localeCompare(b.file.name, undefined, { numeric: true })));
}

// files -> [{ file, date, w, h, seconds, track, audio | picture }]. Those that cannot be opened end up in `bad`.
export async function readClips(files) {
  const good = [], bad = [];
  for (const file of files) {
    try {
      if (isPhoto(file)) {
        const picture = await createImageBitmap(file);
        good.push({ file, picture, w: picture.width, h: picture.height, seconds: PHOTO, date: 0 }); continue;
      }
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) }), track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error('no picture');
      good.push({ file, track, audio: await input.getPrimaryAudioTrack(), w: await track.getDisplayWidth(), h: await track.getDisplayHeight(), seconds: (await track.computeDuration()) - Math.max(0, await track.getFirstTimestamp()), date: +((await input.getMetadataTags().catch(() => ({}))).date ?? 0) });
    } catch (error) { console.error(file.name, error); bad.push(file.name); }
  }
  return { good, bad };
}

// The shape most of the time is filmed in, at the size of the largest clip of that shape. Never more than 1920 by 1080.
export function commonSize(clips) {
  const upright = clips.reduce((sum, c) => sum + (c.h > c.w ? c.seconds : -c.seconds), 0) > 0, same = clips.filter((c) => c.h > c.w === upright), films = same.filter((c) => !c.picture);
  const main = (films.length ? films : same).reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)), k = Math.min(1, 1920 / Math.max(main.w, main.h), 1080 / Math.min(main.w, main.h));
  return [Math.round((main.w * k) / 2) * 2, Math.round((main.h * k) / 2) * 2];
}

// progress(part) returns false to stop. readSound(track, seconds) gives channels at 48,000 samples a second.
// Gives { file, sound: [left, right], joins: [second each clip starts at] }.
export async function join(clips, readSound, progress) {
  const [width, height] = commonSize(clips), canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d'), tiny = new OffscreenCanvas(Math.round(width / 40), Math.round(height / 40)), tctx = tiny.getContext('2d'), half = new OffscreenCanvas(tiny.width * 6, tiny.height * 6), hctx = half.getContext('2d');
  for (const c of [ctx, tctx, hctx]) c.imageSmoothingQuality = 'high';
  // shortcut: the picture is compressed twice (here and when saving), so this copy gets a generous size; read straight from the clips if that is ever visible.
  const quality = new MB.Quality({ bitrate: Math.min(40e6, width * height * 12) }), codec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, quality });
  if (!codec) throw new Error('This browser cannot join videos. Please use a new version of Chrome or Edge.');
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() }), pictures = new MB.CanvasSource(canvas, { codec, quality, keyFrameInterval: 1 });
  output.addVideoTrack(pictures); await output.start();
  const total = clips.reduce((sum, c) => sum + c.seconds, 0), joins = [], sounds = [];
  // Nearly the same shape: fill the frame. Another shape: show all of it on a soft copy of itself (made tiny and enlarged twice, which is much faster than a blur).
  const place = (draw, w, h, zoom = 1) => {
    const fill = Math.max(width / w, height / h), whole = Math.min(width / w, height / h), k = (fill / whole < 1.2 ? fill : whole) * zoom;
    if (fill / whole >= 1.2) { const q = Math.max(tiny.width / w, tiny.height / h); draw(hctx, (half.width - w * q * 6) / 2, (half.height - h * q * 6) / 2, w * q * 6, h * q * 6); tctx.drawImage(half, 0, 0, tiny.width, tiny.height); hctx.drawImage(tiny, 0, 0, half.width, half.height); ctx.drawImage(half, 0, 0, width, height); ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, 0, width, height); }
    draw(ctx, (width - w * k) / 2, (height - h * k) / 2, w * k, h * k);
  };
  let at = 0;
  for (const c of clips) {
    joins.push(at);
    let last = -1, end = 0;
    if (c.picture) {
      const frames = PHOTO * 30;
      for (let i = 0; i < frames; i++) { place((g, ...box) => g.drawImage(c.picture, ...box), c.w, c.h, 1 + 0.08 * (i / frames)); await pictures.add(at + i / 30, 1 / 30); if (i % 15 === 0 && (await progress((at + i / 30) / total)) === false) { await output.cancel(); return null; } }
      end = PHOTO;
    } else {
      let first, shown = 0;
      for await (const f of new MB.VideoSampleSink(c.track).samples()) {
        first ??= f.timestamp;
        const t = f.timestamp - first;
        if (t <= last) { f.close(); continue; }
        place((g, ...box) => f.draw(g, ...box), c.w, c.h);
        const long = f.duration || 1 / 30; f.close(); last = t; end = t + long;
        await pictures.add(at + t, long);
        if (performance.now() - shown > 250) { shown = performance.now(); if ((await progress(Math.min(1, (at + t) / total))) === false) { await output.cancel(); return null; } }
      }
    }
    // One clip was filmed close to the sound and the next from far away: bring them to about the same volume.
    let sound = c.audio && (await c.audio.canDecode()) ? await readSound(c.audio, end) : null;
    if (sound) { const l = loudness(sound); if (l > -50) { const k = 10 ** (Math.max(-12, Math.min(12, -20 - l)) / 20); sound = sound.map((x) => x.map((s) => s * k)); } }
    sounds.push({ at, sound }); at += end;
  }
  pictures.close(); await output.finalize();
  const whole = [0, 1].map((ch) => { const x = new Float32Array(Math.ceil(at * RATE)); for (const { at: from, sound } of sounds) if (sound) { const start = Math.round(from * RATE), part = sound[ch] ?? sound[0]; x.set(part.subarray(0, Math.max(0, x.length - start)), start); } return x; });
  return { file: new File([output.target.buffer], clips[0].file.name, { type: 'video/mp4' }), sound: sounds.some((x) => x.sound) ? whole : null, joins };
}
