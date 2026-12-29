// Run with: node test.mjs
import assert from 'node:assert';
import * as M from './motion.mjs';
import * as S from './sound.mjs';
import * as T from './captions.mjs';
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b}`);

// ---- Movement: a made-up picture, moved, turned and zoomed by a known amount.
const W = 256, H = 144, shape = H / W;
const scene = (x, y) => 128 + 40 * Math.sin(x * 37 + 3 * Math.sin(y * 21)) + 35 * Math.sin(y * 44 + 2 * Math.cos(x * 27)) + 25 * Math.sin((x + y) * 71);
const frame = (m) => { const px = new Uint8ClampedArray(W * H * 4); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) { const [u, v] = M.sourceOf(m, 1, (x + 0.5 - W / 2) / W, (y + 0.5 - H / 2) / W); px[i] = px[i + 1] = px[i + 2] = scene(u, v); px[i + 3] = 255; } return M.greyLevels(px, W, H); };
const known = { x: 0.013, y: -0.008, a: 0.012, s: 0.01 }, found = M.movement(frame(M.STILL), frame(known));
for (const k in known) near(found[k], known[k], 0.0006, 'movement ' + k);
assert.strictEqual(M.movement(M.greyLevels(new Uint8ClampedArray(W * H * 4), W, H), frame(known)), null, 'nothing to follow in a black picture');

// A shaky pan: the shake goes, the pan stays, and no empty edges appear.
const path = (i) => ({ x: 0.002 * i + 0.01 * Math.sin(i * 1.1) + 0.006 * Math.sin(i * 2.3), y: 0.008 * Math.sin(i * 0.9), a: 0.006 * Math.sin(i * 1.3), s: 0 });
const moves = Array.from({ length: 120 }, (_, i) => (i ? Object.fromEntries(Object.keys(known).map((k) => [k, path(i)[k] - path(i - 1)[k]])) : null));
const { fix, shots } = M.steady(moves, [0], 30, shape), rough = (f) => { let s = 0; for (let i = 2; i < 120; i++) s += Math.abs(f(i) - 2 * f(i - 1) + f(i - 2)); return s; };
assert.ok(shots[0].steady && shots[0].zoom <= 1.131);
assert.ok(rough((i) => path(i).x + fix[i].x) < 0.1 * rough((i) => path(i).x), 'most of the shake is gone');
near(path(100).x + fix[100].x - path(20).x - fix[20].x, 0.16, 0.012, 'the pan stays');
for (const m of fix) for (const [x, y] of [[-0.5, -0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, 0.5]]) { const [u, v] = M.sourceOf(m, shots[0].zoom, x, y * shape); assert.ok(Math.abs(u) < 0.5006 && Math.abs(v) < 0.5006 * shape, 'no empty edges'); }
assert.ok(!M.steady(moves.map((m) => m && M.STILL), [0], 30, shape).shots[0].steady, 'a tripod shot is left alone');

const jumps = Array.from({ length: 90 }, (_, i) => (i === 40 ? 0.7 : 0.02));
assert.deepStrictEqual(M.shotStarts(jumps, 30), [0, 40]);
assert.deepStrictEqual(M.shotStarts(jumps.map(() => 0.3), 30), [0], 'a wild shot is one shot');
const calm = Array.from({ length: 300 }, (_, i) => ({ t: i / 30, light: i < 12 ? 2 : 100, move: i > 285 ? 0.08 : 0.002 }));
near(M.usefulPart(calm, 10)[0], 0.42, 0.05, 'black start'); near(M.usefulPart(calm, 10)[1], 9.5, 0.08, 'phone lowered at the end');
assert.deepStrictEqual(M.usefulPart(calm.slice(20, 280), 8.66), [0, 8.66]);
const lamp = Array.from({ length: 90 }, (_, i) => 100 + (i % 2 ? 6 : -6)), light = M.evenLight(lamp, [0]);
assert.ok(light.flicker > 0.03 && Math.abs(lamp[40] * light.gain[40] - lamp[41] * light.gain[41]) < 2, 'flicker evened out');
assert.strictEqual(M.evenLight(Array.from({ length: 90 }, (_, i) => 100 + i / 3), [0]).flicker, 0, 'slow changes stay');
const times = Array.from({ length: 90 }, (_, i) => i / 30), aim = M.framing([{ t: 0, x: 0.3 }, { t: 1, x: 0.32 }, { t: 2, x: 0.8 }], times, [0]);
near(aim[5], 0.3, 0.02, 'follows the face'); near(aim[89], 0.8, 0.1, 'follows the face when it moves');

// ---- The best moments.
const film = Array.from({ length: 1800 }, (_, i) => i / 30), rate = Float32Array.from(film, (t) => (t > 12 && t < 16 ? 1 : 0.4)), spans = [[0, 20], [20, 40], [40, 60]], best = M.bestMoments(rate, film, spans, 15);
near(T.lengthOf(best), 15, 2, 'length of the short film'); assert.ok(best.some(([a, b]) => a >= 11.5 && b <= 16.5), 'the good part is in it');
assert.ok(spans.every(([a, b]) => best.some((p) => p[0] >= a && p[1] <= b)), 'something of every shot'); assert.ok(best.every((p, i) => !i || p[0] > best[i - 1][1]));
let cutAt = 0; for (const [a, b] of M.bestMoments(rate, film, spans, 15, { beat: { period: 0.5, first: 0.2 } })) { cutAt += b - a; near((cutAt - 0.2) % 0.5 < 0.25 ? (cutAt - 0.2) % 0.5 : 0.5 - ((cutAt - 0.2) % 0.5), 0, 0.01, 'cut on the beat'); }
near(T.lengthOf(M.bestMoments(rate, film, [[0, 7], [10, 14], [20, 27]], 15, { beat: { period: 0.545, first: 0.3 } })), 15, 1.5, 'long enough when there is little to choose from');
assert.deepStrictEqual(M.bestMoments(rate, film, [[0, 10]], 15), [[0, 10]], 'a short video stays whole');
const rated = M.rateFrames([0, 1, 2].map((t) => ({ t, light: 100, move: 0, crisp: t === 1 ? 2 : 9 })), [0], [{ t: 2, size: 0.3 }], 1);
assert.ok(rated[1] < rated[0] && rated[0] < rated[2], 'sharp beats blurred, a face beats none');
assert.deepStrictEqual(T.overlap([[0, 5], [6, 9]], [[1, 7]]), [[1, 5], [6, 7]]);

// ---- Sound.
const second = S.RATE, tone = (f, a, n = second * 4) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / second));
assert.strictEqual(S.bandWidths().reduce((a, b) => a + b), 481);
// The official test tone: 997 Hz at full scale in one channel is -3.01 LUFS.
near(S.loudness([tone(997, 1)]), -3.01, 0.05, 'loudness');
// With a model that changes nothing, the sound must come out as it went in.
const x = Float32Array.from({ length: 30000 }, (_, i) => 0.3 * Math.sin(i * 0.05) + 0.2 * Math.sin(i * 0.71)), a = S.analyse(x), same = new Float32Array(5 * a.T * 96 * 2);
for (let i = 0; i < a.T * 96; i++) same[2 * (2 * a.T * 96 + i)] = 1;
const back = S.rebuild(a, new Float32Array(a.T * 32).fill(1), same, x.length);
x.forEach((v, i) => near(back[i], v, 1e-4, 'sound in = sound out at ' + i));
const loud = S.limit([tone(300, 1.6, second)]);
assert.ok(Math.max(...loud[0].map(Math.abs)) <= 10 ** (-1.5 / 20) + 1e-6);
// Quiet speech with a silence in the middle.
const talk = Float32Array.from({ length: second * 6 }, (_, i) => (i > second * 2.5 && i < second * 4 ? 0 : 0.02 * Math.sin(i * 0.03) * (1 + Math.sin(i * 0.0006)))), sp = S.speech(talk);
near(sp.pauses[0][0], 2.5, 0.25, 'pause start'); near(sp.pauses[0][1], 4, 0.25, 'pause end');
near(S.finish([talk], { clean: talk, on: sp.on, kind: 'voice' }).after, -14, 1.5, 'finished loudness');
assert.ok(S.finish([talk.map((v) => v / 100)], { kind: 'other' }).after < -40, 'near silence is not blown up');
// A drum at 100 beats a minute, starting after 0.25 s, with noise around it.
const drum = Float32Array.from({ length: second * 20 }, (_, i) => { const t = (i / second - 0.25 + 60) % 0.6; return 0.01 * Math.sin(i * i) + (t < 0.08 ? 0.6 * Math.sin(i * 0.03) * (1 - t / 0.08) : 0); }), beat = S.beats([drum]);
near(beat.period, 0.6, 0.003, 'time between beats'); near(beat.first, 0.25, 0.03, 'first beat');
assert.strictEqual(S.beats([Float32Array.from({ length: second * 10 }, (_, i) => 0.2 * Math.sin(i * 0.05))]), null, 'a steady tone has no beat');
const under = S.musicBed(second * 4, [tone(300, 0.3, second)], Uint8Array.from({ length: 200 }, (_, i) => (i > 100 ? 1 : 0)), 1), strong = (f, t) => Math.max(...f.subarray(second * t, second * (t + 0.5)));
assert.ok(strong(under[0], 1) > 2 * strong(under[0], 2.4), 'music steps back for speech'); assert.strictEqual(S.together([talk, talk], [talk]).length, 2);
assert.strictEqual(S.cutSound([x], [[0, 0.1], [0.2, 0.3]])[0].length, 9600);

// ---- Captions.
const say = (text, gap = 0) => text.split(' ').map((t, i) => ({ text: ' ' + t, from: i * 0.3 + gap, to: i * 0.3 + 0.28 + gap }));
const words = T.tidyWords([...say('Hello there. This is a rather long sentence, with a comma and many more words in it'), ...say('And later on.', 9)]), caps = T.toCaptions(words);
assert.strictEqual(caps[0].text, 'Hello there.'); assert.strictEqual(caps.at(-1).text, 'And later on.');
assert.ok(caps.every((c, i) => c.text.length <= 42 && c.to > c.from && (!caps[i + 1] || c.to <= caps[i + 1].from)));
assert.strictEqual(T.tidyWords(Array.from({ length: 40 }, (_, i) => ({ text: ' you', from: i, to: i + 0.4 }))).length < 10, true, 'loops are cut');
assert.strictEqual(T.tidyWords(say('made up'), () => false).length, 0, 'nothing in silence');
assert.strictEqual(T.toCaptions(T.tidyWords([{ text: ' 你好', from: 0, to: 1 }, { text: '世界', from: 1, to: 2 }]))[0].text, '你好世界');
assert.strictEqual(T.retext(caps[0], 'Hi over there').words.length, 3);
const keep = T.withoutPauses([[2, 4], [6, 6.3]], 0, 10);
assert.deepStrictEqual(keep, [[0, 2.2], [3.8, 10]]);
near(T.newTime(keep, 4), 2.4, 1e-9, 'time after a cut'); assert.strictEqual(T.newTime(keep, 3), null); near(T.lengthOf(keep), 8.4, 1e-9, 'length');
assert.match(T.toSrt([{ from: 4, to: 5, text: 'Hi' }], keep), /^1\n00:00:02,400 --> 00:00:03,400\nHi\n/);
const cube = 'TITLE "x"\nLUT_3D_SIZE 2\n' + Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${i >> 2}`).join('\n');
assert.strictEqual(T.readCube(cube).data[3], 1); assert.throws(() => T.readCube('LUT_3D_SIZE 2\n0 0 0'));
assert.deepStrictEqual(T.without([[0, 5], [6, 9]], [[1, 2], [4, 7]]), [[0, 1], [2, 4], [7, 9]]);
{ const w = (text, from) => ({ text, from, to: from + 0.2 }); assert.deepStrictEqual(T.fillers([w('Um,', 0), w('I', 1), w('went', 1.3), w('the', 2), w('the', 2.3), w('sea.', 2.6), w('Very', 3), w('very', 5)]).map(([a]) => a), [0, 2]); }
console.log('all checks passed');
