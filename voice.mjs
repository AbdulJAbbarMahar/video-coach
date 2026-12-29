// Works beside the page, so the page stays usable: cleans voices and writes down what is said. Nothing is sent anywhere.
import { analyse, rebuild } from './sound.mjs';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/', SPEECH = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';
const CLEANER = 'https://huggingface.co/soniqo/DeepFilterNet3-ONNX/resolve/main/deepfilter.onnx';
const threads = globalThis.crossOriginIsolated ? Math.min(6, navigator.hardwareConcurrency >> 1 || 1) : 1;

const loaded = {};
const once = (key, make) => (loaded[key] ??= make().catch((error) => { delete loaded[key]; throw error; }));
async function download(url) {
  const store = await globalThis.caches?.open('video-coach-models').catch(() => null);
  let reply = await store?.match(url);
  if (!reply) { reply = await fetch(url); if (!reply.ok) throw new Error(`${url} answered ${reply.status}`); await store?.put(url, reply.clone()).catch(() => {}); }
  return new Uint8Array(await reply.arrayBuffer());
}
const cleaner = () => once('cleaner', async () => {
  const [ort, file] = await Promise.all([import(ORT + 'ort.wasm.min.mjs'), download(CLEANER)]);
  ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = threads;
  return { ort, model: await ort.InferenceSession.create(file) };
});

// x = one channel at 48 kHz. In pieces of 10 seconds, each with a second before it so the model has settled in.
async function clean(x, progress) {
  const { ort, model } = await cleaner(), a = analyse(x), { T } = a, mask = new Float32Array(T * 32), coefs = new Float32Array(5 * T * 96 * 2);
  for (let from = 0; from < T; from += 1000) {
    const start = Math.max(0, from - 100), end = Math.min(T, from + 1010), n = end - start, upto = Math.min(T, from + 1000) - start, skip = from - start;
    const low = new Float32Array(2 * n * 96);
    low.set(a.low.subarray(start * 96, end * 96)); low.set(a.low.subarray((T + start) * 96, (T + end) * 96), n * 96);
    const out = await model.run({ feat_erb: new ort.Tensor('float32', a.bands.slice(start * 32, end * 32), [1, 1, n, 32]), feat_spec: new ort.Tensor('float32', low, [1, 2, n, 96]) });
    mask.set(out.erb_mask.data.subarray(skip * 32, upto * 32), from * 32);
    for (let o = 0; o < 5; o++) coefs.set(out.df_coefs.data.subarray((o * n + skip) * 192, (o * n + upto) * 192), (o * T + from) * 192);
    progress(Math.min(1, (from + 1000) / T));
  }
  return rebuild(a, mask, coefs, x.length);
}

const writer = (size, progress) => once('writer-' + size, async () => {
  const lib = await import(SPEECH), id = `onnx-community/whisper-${size}_timestamped`, seen = {};
  lib.env.backends.onnx.wasm.numThreads = threads;
  const progress_callback = (p) => { if (p.status === 'progress' && p.total) { seen[p.file] = [p.loaded, p.total]; const all = Object.values(seen); progress(all.reduce((s, v) => s + v[0], 0) / all.reduce((s, v) => s + v[1], 0)); } };
  return { lib, pipe: await lib.pipeline('automatic-speech-recognition', id, { dtype: 'q8', device: 'wasm', progress_callback }) };
});

// Which language is spoken and how sure that is (0 to 1): the model's own first guess, from the first 30 seconds that contain speech.
async function languageOf({ lib, pipe }, x) {
  const { model, processor, tokenizer } = pipe, { input_features } = await processor(x.slice(0, 16000 * 30));
  const start = tokenizer.convert_tokens_to_ids?.(['<|startoftranscript|>'])?.[0] ?? 50258;
  const { logits } = await model({ input_features, decoder_input_ids: new lib.Tensor('int64', [BigInt(start)], [1, 1]) }), row = logits.data, map = model.generation_config.lang_to_id;
  const all = Object.entries(map).map(([name, id]) => [name.replace(/[<|>]/g, ''), Math.exp(row[id])]).sort((a, b) => b[1] - a[1]);
  return { name: all[0][0], sure: all[0][1] / all.reduce((sum, v) => sum + v[1], 0) };
}

// x = one channel at 16 kHz. Returns { language, sure, words: [{ text, from, to }] }.
async function write(x, { size, language, english, talkFrom = 0, quiet = [] }, progress) {
  const load = (which) => writer(which, (p) => progress(p, 'Downloading the speech AI, only the first time')), begin = x.subarray(Math.floor(talkFrom * 16000));
  let tool = await load(size === 'small' ? 'small' : 'base');
  progress(0, 'Listening');
  let guess = await languageOf(tool, begin);
  // Not sure which language it hears means it hears badly: then the bigger model is worth its download.
  if (size === 'auto' && guess.sure < 0.7) { tool = await load('small'); progress(0, 'Listening closely'); guess = await languageOf(tool, begin); }
  const spoken = language || guess.name, words = [], step = 28 * 16000;
  // Own pieces of about 28 seconds, cut at the quietest place near the end, so no word is split and progress can be shown.
  // It also gives up after a long silence, so what follows one is a new piece.
  const talk = [], length = x.length / 16000; let from = 0;
  for (const [a, b] of quiet) { if (a > from + 0.2) talk.push([from, a + 0.3]); from = Math.max(0, b - 0.3); }
  if (length - from > 0.4 || !talk.length) talk.push([from, length]);
  for (const [a, b] of talk) for (let at = Math.floor(a * 16000), stop = Math.min(x.length, Math.floor(b * 16000)); at < stop;) {
    let end = Math.min(stop, at + step);
    if (end < stop) { let least = Infinity, best = end; for (let i = end - 6 * 16000; i < end; i += 800) { let s = 0; for (let j = i; j < i + 3200; j += 4) s += x[j] * x[j]; if (s < least) { least = s; best = i + 1600; } } end = best; }
    const { chunks = [] } = await tool.pipe(x.slice(at, end), { return_timestamps: 'word', language: spoken, task: english ? 'translate' : 'transcribe', no_repeat_ngram_size: 6 });
    for (const { text, timestamp: [since, until] } of chunks) words.push({ text, from: at / 16000 + since, to: until == null ? null : at / 16000 + until });
    at = end; progress(at / x.length, 'Listening');
  }
  return { language: spoken, sure: guess.sure, words };
}

onmessage = async ({ data: { id, job, x, options } }) => {
  const progress = (part, text) => postMessage({ id, part, text });
  try { const result = await (job === 'clean' ? clean(x, progress) : write(x, options, progress)); postMessage({ id, result }, job === 'clean' ? [result.buffer] : []); } catch (error) { postMessage({ id, error: String(error?.message ?? error) }); }
};
