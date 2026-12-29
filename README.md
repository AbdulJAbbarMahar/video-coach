# Video Coach

Drop in a phone video and it is edited for you. Free, open source, no account. The video never leaves your device.

**Use it now: https://abduljabbarmahar.github.io/video-coach/**

## What it does by itself

- **Picture:** corrects the colour of the light, brightness and contrast for each shot, and makes faces bright enough.
- **Shake:** steadies the camera without empty edges. Up to 13% of the edges is cropped.
- **Voice:** removes background noise, evens out loud and quiet parts, and sets the volume the big apps use (−14 LUFS).
- **Captions:** writes down what is said, in about 30 languages, or translates it to English.
- **Cutting:** removes black or wild starts and ends, and long pauses when somebody talks to the camera.
- **Several clips:** choose clips and photos together and they become one film, in the order they were taken. You can change the order.
- **Flicker and grain:** evened out when they are there.

With one choice it also makes a short film of the best 15, 30 or 60 seconds, with cuts on the beat of your music, a title and a cover picture. Or cut the video by its text: press "Cut out" next to a sentence and picture and sound go with it.

The page says what was changed and why. You can change everything: looks, sliders, your own LUT file (.cube), caption style and words, music that gets quieter under speech, and shapes for TikTok, Instagram and YouTube that follow the face or keep the whole picture with soft edges. Your last video is kept in the browser, so you can continue later.

## Good to know

- Use a new version of Chrome or Edge. Clips up to about 2 minutes work best.
- The first video takes longer: about 200 MB of AI is downloaded once. For speech that is hard to understand a better model (250 MB) is fetched too.
- It cannot repair a blurry picture, and noisy speech can give wrong words. Read the captions once before you post.
- What is still missing: [GAPS.md](GAPS.md).

## Run it yourself

```
python -m http.server 8000
```

Then open http://localhost:8000. There is nothing to build. Tests: `node test.mjs`.

How it decides, and where that knowledge comes from: [GUIDE.md](GUIDE.md).

## Uses

[Mediabunny](https://mediabunny.dev) (reading and writing video, MPL-2.0), [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet) (voice cleaning, MIT/Apache-2.0), [Whisper](https://github.com/openai/whisper) through [Transformers.js](https://github.com/huggingface/transformers.js) (captions), [MediaPipe](https://github.com/google-ai-edge/mediapipe) (faces, speech or music, Apache-2.0), [ONNX Runtime](https://onnxruntime.ai) (MIT), and the colour engine of [Photo Coach](https://github.com/AbdulJAbbarMahar/photo-coach).

`expert.bin` is the sRGB model of [Image-Adaptive 3D LUT](https://github.com/HuiZeng/Image-Adaptive-3DLUT), and scenes are recognised with [TinyCLIP](https://huggingface.co/rub-1/TinyCLIP-ViT-8M-16-image-encoder-ONNX) (MIT).

## License

MIT, except `expert.bin`, which is Apache-2.0 (see [LICENSE-APACHE.txt](LICENSE-APACHE.txt)).
