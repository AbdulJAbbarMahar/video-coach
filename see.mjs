// Small AI helpers that look at frames and listen to the sound: kind of scene, faces, speech or music. All in the browser.
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0', AUDIO = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@1.5.0', ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const FACES = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite', SOUNDS = 'https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite';
const SCENE = 'https://huggingface.co/rub-1/TinyCLIP-ViT-8M-16-image-encoder-ONNX/resolve/2cf4bbbf7a1e30e05f54b2cf1d5e4340bd1bb73d/onnx/vision_model_quantized.onnx';
const loaded = {};
const once = (key, make) => (loaded[key] ??= make().catch((error) => { delete loaded[key]; throw error; }));
async function download(url) {
  const store = await globalThis.caches?.open('video-coach-models').catch(() => null);
  let reply = await store?.match(url);
  if (!reply) { reply = await fetch(url); if (!reply.ok) throw new Error(`${url} answered ${reply.status}`); await store?.put(url, reply.clone()).catch(() => {}); }
  return new Uint8Array(await reply.arrayBuffer());
}

export const faceFinder = () => once('faces', async () => {
  const [lib, modelAssetBuffer] = await Promise.all([import(VISION + '/vision_bundle.mjs'), download(FACES)]);
  const tool = await lib.FaceDetector.createFromOptions(await lib.FilesetResolver.forVisionTasks(VISION + '/wasm'), { baseOptions: { modelAssetBuffer }, runningMode: 'IMAGE', minDetectionConfidence: 0.6 });
  // Faces as { x, y, size } in parts of the picture, the largest first.
  return (canvas) => tool.detect(canvas).detections.map(({ boundingBox: b }) => ({ x: (b.originX + b.width / 2) / canvas.width, y: (b.originY + b.height / 2) / canvas.height, size: b.width / canvas.width })).sort((a, b) => b.size - a.size);
});

export const sceneFinder = () => once('scene', async () => {
  const [ort, file, scenes] = await Promise.all([import(ORT + 'ort.wasm.min.mjs'), download(SCENE), fetch('scenes.json').then((r) => r.json())]);
  ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1;
  const model = await ort.InferenceSession.create(file), small = new OffscreenCanvas(224, 224), ctx = small.getContext('2d', { willReadFrequently: true });
  const mean = [0.48145466, 0.4578275, 0.40821073], std = [0.26862954, 0.26130258, 0.27577711];
  const look = async (px) => {
    const data = new Float32Array(3 * 224 * 224);
    for (let j = 0; j < 224 * 224; j++) for (let c = 0; c < 3; c++) data[c * 224 * 224 + j] = (px[j * 4 + c] / 255 - mean[c]) / std[c];
    const { image_embeds } = await model.run({ pixel_values: new ort.Tensor('float32', data, [1, 3, 224, 224]) }), v = image_embeds.data, n = Math.hypot(...v);
    return Object.fromEntries(Object.entries(scenes).map(([k, words]) => [k, words.reduce((a, x, i) => a + (x * v[i]) / n, 0)]));
  };
  return async (canvas) => {
    const side = Math.min(canvas.width, canvas.height);
    ctx.drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) / 2, side, side, 0, 0, 224, 224);
    const px = ctx.getImageData(0, 0, 224, 224).data, first = await look(px);
    // An orange lamp looks like a sunset. A real sunset still looks like one when the tint is taken out.
    return first.sunset === Math.max(...Object.values(first)) ? look(globalThis.Autopilot.greyLight(px)) : first;
  };
});

// How much of the sound is speech and how much is music, 0 to 1.
export async function soundKind(x, rate) {
  const tool = await once('sounds', async () => {
    const [lib, modelAssetBuffer] = await Promise.all([import(AUDIO + '/audio_bundle.mjs'), download(SOUNDS)]);
    return lib.AudioClassifier.createFromOptions(await lib.FilesetResolver.forAudioTasks(AUDIO + '/wasm'), { baseOptions: { modelAssetBuffer }, maxResults: 12 });
  });
  const parts = tool.classify(x, rate), score = (part, names) => Math.max(0, ...(part.classifications[0]?.categories ?? []).filter((c) => names.includes(c.categoryName)).map((c) => c.score));
  const speech = parts.map((p) => score(p, ['Speech', 'Narration, monologue', 'Conversation', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'])), music = parts.map((p) => score(p, ['Music', 'Singing', 'Song', 'Musical instrument', 'Choir', 'Guitar', 'Piano', 'Drum']));
  return { speech: speech.filter((v) => v > 0.3).length / Math.max(1, parts.length), music: music.filter((v, i) => v > 0.3 && v > speech[i] * 0.6).length / Math.max(1, parts.length), parts: parts.length, talk: speech.map((v) => v > 0.3) };
}
