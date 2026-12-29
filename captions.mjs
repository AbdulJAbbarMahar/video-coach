// Turns spoken words with times into captions people can read. Pure logic, no page needed.
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
export const isRightToLeft = (text) => RIGHT_TO_LEFT.test(text);

// The speech AI sometimes invents words in silence and gives odd times. active(from, to) = is there a voice in that stretch?
export function tidyWords(words, active = () => true) {
  const out = [];
  for (const { text, from, to } of words) {
    if (!text.trim() || !Number.isFinite(from)) continue;
    const end = Math.min(Number.isFinite(to) && to > from ? to : from + 0.3, from + 2), start = Math.max(from, out.at(-1)?.from ?? 0);
    if (!active(start - 0.15, end + 0.15) || /^\s*[\[(♪*]/.test(text)) continue;
    if (out.length) out.at(-1).to = Math.min(out.at(-1).to, Math.max(start, out.at(-1).from + 0.05));
    out.push({ text: text.trim(), glue: !/^\s/.test(text) && out.length > 0, from: start, to: Math.max(end, start + 0.05) });
  }
  // The same few words over and over are a known fault of the speech AI, not speech.
  return out.filter((w, i) => !(i >= 6 && [1, 2, 3].some((n) => Array.from({ length: 6 }, (_, k) => k).every((k) => i - k - n >= 0 && out[i - k].text === out[i - k - n].text))));
}
const join = (words) => words.map((w, i) => (i && !w.glue ? ' ' : '') + w.text).join('');

// Break at sentence ends and pauses; otherwise before the line gets too long to read at a glance.
export function toCaptions(words, { letters = 42, pause = 0.6 } = {}) {
  const list = [];
  let now = [];
  const close = () => { if (now.length) list.push({ from: now[0].from, to: now.at(-1).to, text: join(now), words: now }); now = []; };
  words.forEach((w, i) => {
    if (now.length && join([...now, w]).length > letters) {
      // Rather break after a comma than leave a word or two hanging.
      const comma = now.findLastIndex((x) => /[,;:،、]$/.test(x.text)), rest = comma > now.length / 3 && comma < now.length - 1 ? now.splice(comma + 1) : [];
      close(); now = rest;
    }
    now.push(w);
    const next = words[i + 1];
    if (/[.?!…。？！؟۔]["')\]]?$/.test(w.text) || (next && next.from - w.to > pause)) close();
  });
  close();
  // Leave each one up long enough to read, but never over the next.
  list.forEach((c, i) => { c.to = Math.min(Math.max(c.to + 0.25, c.from + 0.9), list[i + 1]?.from ?? Infinity); });
  return list;
}

// Somebody corrected the text: keep the times, shared out over the new words by length.
export function retext(caption, text) {
  const parts = text.trim().split(/\s+/).filter(Boolean), total = parts.join('').length || 1, last = caption.words.at(-1)?.to ?? caption.to;
  if (parts.length === caption.words.length) return { ...caption, text, words: caption.words.map((w, i) => ({ ...w, text: parts[i], glue: false })) };
  let at = caption.from;
  return { ...caption, text, words: parts.map((p) => { const from = at; at += ((last - caption.from) * p.length) / total; return { text: p, glue: false, from, to: at }; }) };
}

// keep = [[from, to], ...] in seconds of the original. Gives the time in the finished video, or null if that moment was cut.
export function newTime(keep, t) {
  let at = 0;
  for (const [from, to] of keep) { if (t < from) return null; if (t <= to) return at + t - from; at += to - from; }
  return null;
}
// The stretches that are in both lists.
export const overlap = (a, b) => a.flatMap(([from, to]) => b.map(([x, y]) => [Math.max(from, x), Math.min(to, y)])).filter(([x, y]) => y - x > 0.05);
export const lengthOf = (keep) => keep.reduce((sum, [a, b]) => sum + b - a, 0);

// Take the stretches in cuts out of keep.
export const without = (keep, cuts) => cuts.reduce((list, [a, b]) => list.flatMap(([from, to]) => (b <= from || a >= to ? [[from, to]] : [[from, a], [b, to]].filter(([x, y]) => y - x > 0.05))), keep);
// Where "um" is said, or the same word twice in a row. Only sounds that are not a real word in some other language.
const FILLER = /^(u+h*m+|u+h+|e+rm+|h+m+|mhm+|ä+h*m*|e+uh+|ehm+)$/i;
export function fillers(words) {
  const bare = words.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''));
  return words.flatMap((w, i) => (FILLER.test(bare[i]) || (bare[i] && bare[i] === bare[i + 1] && !/[,.!?]$/.test(w.text) && words[i + 1].from - w.from < 0.7) ? [[w.from, Math.min(words[i + 1]?.from ?? w.to, w.to + 0.3)]] : []));
}

// Remove long silences inside [start, end]. A little air stays on both sides, so words are not clipped.
export function withoutPauses(pauses, start, end, { longest = 0.9, air = 0.2 } = {}) {
  const keep = [];
  let at = start;
  for (const [from, to] of pauses) {
    const a = Math.max(from + air, start), b = Math.min(to - air, end);
    if (to - from < longest || b - a < 0.3) continue;
    if (a - at > 0.3) keep.push([at, a]);
    at = b;
  }
  if (end - at > 0.2) keep.push([at, end]);
  return keep.length ? keep : [[start, end]];
}

const stamp = (t) => { const ms = Math.round(t * 1000), p = (v, n = 2) => String(v).padStart(n, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
export function toSrt(captions, keep) {
  return captions.flatMap((c) => {
    const inside = keep.flatMap(([a, b]) => (c.to > a && c.from < b ? [[newTime(keep, Math.max(a, c.from)), newTime(keep, Math.min(b, c.to))]] : []));
    return inside.length ? [[inside[0][0], inside.at(-1)[1], c.text]] : [];
  }).map(([a, b, text], i) => `${i + 1}\n${stamp(a)} --> ${stamp(b)}\n${text}\n`).join('\n');
}

// A .cube colour file ("LUT"), as sold and shared by colourists. Returns { size, data } with values 0 to 1, red changing fastest.
export function readCube(text) {
  const size = +(/LUT_3D_SIZE\s+(\d+)/.exec(text)?.[1] ?? 0), rows = [];
  if (!size || size > 129) throw new Error('This is not a 3D LUT file (.cube).');
  for (const line of text.split(/\r?\n/)) if (/^\s*[-+.\d]/.test(line)) { const v = line.trim().split(/\s+/).map(Number); if (v.length >= 3 && v.every(Number.isFinite)) rows.push(v[0], v[1], v[2]); }
  if (rows.length !== size ** 3 * 3) throw new Error('This LUT file is damaged or not complete.');
  return { size, data: Float32Array.from(rows) };
}
