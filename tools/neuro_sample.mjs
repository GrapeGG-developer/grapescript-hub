#!/usr/bin/env node
/**
 * Проверка готовых весов без приложения: генерация текста из .bin + .json.
 *
 *   node tools/neuro_sample.mjs weights/neuro-xl "GrapeScript Hub — " 300 0.65
 */
import fs from 'node:fs';

const [prefix = 'weights/neuro-xl', seed = 'GrapeScript', count = '200', temp = '0.7'] = process.argv.slice(2);
const meta = JSON.parse(fs.readFileSync(prefix + '.json', 'utf8'));
const buf = fs.readFileSync(prefix + '.bin');

const { ctx: C, hidden: H } = meta.arch;
const chars = (meta.vocabChars || '').split('');
const index = Object.fromEntries(chars.map((c, i) => [c, i]));
const V = chars.length;
const need = (C * V * H + H + H * V + V) * 4;
if (buf.byteLength !== need) {
  console.error(`размер не совпал: ${buf.byteLength} ≠ ${need}`);
  process.exit(1);
}
const f = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
let o = 0;
const take = (n) => { const a = f.subarray(o, o + n); o += n; return a; };
const W1 = take(C * V * H);
const b1 = take(H);
const W2 = take(H * V);
const b2 = take(V);

const h = new Float32Array(H);
const logits = new Float32Array(V);

function peek(win) {
  for (let i = 0; i < H; i++) h[i] = b1[i];
  for (let c = 0; c < C; c++) {
    const off = (c * V + (index[win[c]] ?? 0)) * H;
    for (let i = 0; i < H; i++) h[i] += W1[off + i];
  }
  for (let i = 0; i < H; i++) h[i] = Math.tanh(h[i]);
  logits.set(b2);
  for (let i = 0; i < H; i++) {
    const hv = h[i];
    if (!hv) continue;
    const off = i * V;
    for (let v = 0; v < V; v++) logits[v] += W2[off + v] * hv;
  }
  return logits;
}

let out = String(seed);
while (out.length < C) out = out[0] + out;
const T = Math.max(0.15, Number(temp));
for (let n = 0; n < Number(count); n++) {
  const lg = peek(out.slice(-C).split(''));
  const idx = Array.from({ length: V }, (_, v) => v).sort((a, b) => lg[b] - lg[a]).slice(0, 8);
  let mx = -Infinity;
  for (const v of idx) if (lg[v] > mx) mx = lg[v];
  let sum = 0;
  const pr = idx.map((v) => { const e = Math.exp((lg[v] - mx) / T); sum += e; return e; });
  let r = Math.random() * sum;
  let chosen = idx[idx.length - 1];
  for (let i = 0; i < idx.length; i++) { r -= pr[i]; if (r <= 0) { chosen = idx[i]; break; } }
  out += chars[chosen] ?? ' ';
}

console.log(`модель: ${(meta.params / 1000000).toFixed(2)} млн весов · контекст ${C} · скрытых ${H} · ошибка ${meta.loss} · перплексия ${meta.perplexity} · ${(buf.byteLength / 1048576).toFixed(2)} МБ`);
console.log(`---\n${out}\n---`);
