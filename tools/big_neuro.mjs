#!/usr/bin/env node
/**
 * Обучение большой символьной языковой модели GrapeScript Neuro на корпусе проекта.
 *
 *   node tools/big_neuro.mjs --hidden 512 --ctx 16 --steps 200000 --out weights/neuro-xl
 *
 * Выход:
 *   <out>.bin   — сырые веса fp32: W1 (ctx*V*H), b1 (H), W2 (H*V), b2 (V)
 *   <out>.json  — манифест: словарь, размеры, ошибка, перплексия, sha256, примеры
 *   <out>.b64   — те же веса в base64 (для загрузки в приложение одним файлом)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
    return acc;
  }, [])
);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const H = Number(args.hidden || 512);
const C = Number(args.ctx || 16);
const STEPS = Number(args.steps || 200000);
const OUT = path.resolve(ROOT, args.out || 'weights/neuro-xl.bin').replace(/\.bin$/, '');
const LR = Number(args.lr || 0.004);

/* ------------------------------------------------------------------ корпус */

const FILES = [
  'README.md', 'CHANGELOG.md', 'ROADMAP.md', 'docs/PLAN-2.0.md',
  'app/assets/www/app.js', 'app/assets/www/style.css',
  'admin/app.js', 'admin/content.json',
  'vercel/api/gateway.js', 'vercel/lib/models.js',
  'vercel/handlers/chat.js', 'vercel/handlers/models.js', 'vercel/handlers/research.js',
  'vercel/handlers/image.js', 'vercel/handlers/admin/code.js', 'vercel/handlers/admin/distill.js',
  'vercel/handlers/admin/models.js', 'vercel/handlers/admin/publish.js',
  'app/src/com/grapescript/hub/MainActivity.java',
  'app/src/com/grapescript/hub/NativeBridge.java',
  'tools/make_catalog.py', 'tools/import_from_github.py', 'tools/sync_site.py',
  'build.sh',
];

function corpus() {
  let text = '';
  for (const rel of FILES) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const body = fs.readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');
    text += `\n\n### ${rel}\n\n` + body;
  }
  return text;
}

let text;
if (args.corpus) {
  text = fs.readFileSync(path.resolve(ROOT, args.corpus), 'utf8').replace(/\r\n?/g, '\n');
  console.log(`корпус из файла: ${args.corpus}`);
} else {
  text = corpus();
}
const chars = Array.from(new Set(text.split(''))).sort();
const index = Object.fromEntries(chars.map((c, i) => [c, i]));
const V = chars.length;
const N = text.length - C - 1;

console.log(`корпус: ${(text.length / 1024).toFixed(0)} КБ, словарь ${V}, контекст ${C}, скрытых ${H}`);
console.log(`параметров: ${(C * V * H + H + H * V + V).toLocaleString('ru-RU')}`);

/* ------------------------------------------------------------------- модель */

let W1 = new Float32Array(C * V * H);
const b1 = new Float32Array(H);
let W2 = new Float32Array(H * V);
const b2 = new Float32Array(V);
let baseSteps = 0;
const s1 = Math.sqrt(2 / (C * V));
const s2 = Math.sqrt(1 / H);
for (let i = 0; i < W1.length; i++) W1[i] = (Math.random() * 2 - 1) * s1;
for (let i = 0; i < W2.length; i++) W2[i] = (Math.random() * 2 - 1) * s2;

// --resume <префикс без расширения>: продолжаем с сохранённых весов
if (args.resume) {
  const pre = path.resolve(ROOT, args.resume);
  const raw = fs.readFileSync(pre + '.bin');
  const meta = JSON.parse(fs.readFileSync(pre + '.json', 'utf8'));
  if (meta.arch.ctx !== C || meta.arch.hidden !== H || meta.arch.vocab !== V || meta.vocabChars !== chars.join('')) {
    throw new Error('форма весов не совпадает: контекст/скрытых/словарь другие');
  }
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  let o = 0;
  const take = (n) => { const a = f.subarray(o, o + n); o += n; return new Float32Array(a); };
  W1 = take(C * V * H);
  const b1r = take(H); b1.set(b1r);
  W2 = take(H * V);
  const b2r = take(V); b2.set(b2r);
  baseSteps = meta.steps || 0;
  console.log(`продолжаю с ${pre}.bin · было шагов ${meta.steps}, ошибка ${meta.loss}`);
}

const mW1 = new Float32Array(W1.length), vW1 = new Float32Array(W1.length);
const mW2 = new Float32Array(W2.length), vW2 = new Float32Array(W2.length);
const mb1 = new Float32Array(H), vb1 = new Float32Array(H);
const mb2 = new Float32Array(V), vb2 = new Float32Array(V);

const x = new Int32Array(C);
const h = new Float32Array(H);
const logits = new Float32Array(V);
const p = new Float32Array(V);
const dh = new Float32Array(H);

let t = 0;

function learn(pos, lr) {
  const tIdx = index[text[pos + C]];
  if (tIdx === undefined) return -1;
  for (let c = 0; c < C; c++) x[c] = index[text[pos + c]] ?? 0;

  for (let i = 0; i < H; i++) h[i] = b1[i];
  for (let c = 0; c < C; c++) {
    const off = (c * V + x[c]) * H;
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
  let max = -Infinity;
  for (let v = 0; v < V; v++) if (logits[v] > max) max = logits[v];
  let sum = 0;
  for (let v = 0; v < V; v++) { p[v] = Math.exp(logits[v] - max); sum += p[v]; }
  if (!(sum > 0) || !isFinite(sum)) return -1;
  const inv = 1 / sum;
  for (let v = 0; v < V; v++) p[v] *= inv;
  const loss = -Math.log(Math.max(p[tIdx], 1e-9));
  if (!isFinite(loss)) return -1;
  p[tIdx] -= 1;

  t++;
  const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;
  const corr = Math.sqrt(1 - Math.pow(beta2, t)) / (1 - Math.pow(beta1, t));
  const k = lr * corr;

  for (let i = 0; i < H; i++) {
    const off = i * V;
    let g = 0;
    const hv = h[i];
    for (let v = 0; v < V; v++) {
      const d = p[v];
      if (!d) continue;
      g += W2[off + v] * d;
      const j = off + v;
      const gr = d * hv;
      mW2[j] = beta1 * mW2[j] + (1 - beta1) * gr;
      vW2[j] = beta2 * vW2[j] + (1 - beta2) * gr * gr;
      W2[j] -= k * mW2[j] / (Math.sqrt(vW2[j]) + eps);
    }
    dh[i] = g * (1 - hv * hv);
  }
  for (let v = 0; v < V; v++) {
    const gr = p[v];
    mb2[v] = beta1 * mb2[v] + (1 - beta1) * gr;
    vb2[v] = beta2 * vb2[v] + (1 - beta2) * gr * gr;
    b2[v] -= k * mb2[v] / (Math.sqrt(vb2[v]) + eps);
  }
  for (let i = 0; i < H; i++) {
    const d = dh[i];
    if (!d || !isFinite(d)) continue;
    mb1[i] = beta1 * mb1[i] + (1 - beta1) * d;
    vb1[i] = beta2 * vb1[i] + (1 - beta2) * d * d;
    b1[i] -= k * mb1[i] / (Math.sqrt(vb1[i]) + eps);
    for (let c = 0; c < C; c++) {
      const j = (c * V + x[c]) * H + i;
      mW1[j] = beta1 * mW1[j] + (1 - beta1) * d;
      vW1[j] = beta2 * vW1[j] + (1 - beta2) * d * d;
      W1[j] -= k * mW1[j] / (Math.sqrt(vW1[j]) + eps);
    }
  }
  return loss;
}

function peek(win) {
  for (let c = 0; c < C; c++) x[c] = index[win[c]] ?? 0;
  for (let i = 0; i < H; i++) h[i] = b1[i];
  for (let c = 0; c < C; c++) {
    const off = (c * V + x[c]) * H;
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

function generate(seed, count = 200, temp = 0.7, topK = 8) {
  let out = seed || chars[0];
  while (out.length < C) out = out[0] + out;
  for (let n = 0; n < count; n++) {
    const lg = peek(out.slice(-C).split(''));
    const T = Math.max(0.15, temp);
    const idx = Array.from({ length: V }, (_, v) => v).sort((a, b) => lg[b] - lg[a]).slice(0, Math.min(topK, V));
    let mx = -Infinity;
    for (const v of idx) if (lg[v] > mx) mx = lg[v];
    let sum = 0;
    const pr = idx.map((v) => { const e = Math.exp((lg[v] - mx) / T); sum += e; return e; });
    let r = Math.random() * sum;
    let chosen = idx[idx.length - 1];
    for (let i = 0; i < idx.length; i++) { r -= pr[i]; if (r <= 0) { chosen = idx[i]; break; } }
    out += chars[chosen] ?? ' ';
  }
  return out;
}

/* ------------------------------------------------------------------ обучение */

const started = Date.now();
let sum = 0, cnt = 0, shown = 0;
const epochSize = Math.min(N, Math.floor(STEPS / Number(args.epochs || 3)));
for (let s = 0; s < STEPS; s++) {
  const pos = Math.floor(Math.random() * N);
  const l = learn(pos, LR * (1 - 0.7 * (s / STEPS)));
  if (l >= 0) { sum += l; cnt++; }
  if (s % 20000 === 0 && s > 0) {
    const mean = sum / Math.max(1, cnt);
    const secs = (Date.now() - started) / 1000;
    console.log(`шаг ${s.toLocaleString('ru-RU')} · ошибка ${mean.toFixed(3)} · перплексия ${Math.exp(mean).toFixed(1)} · ${(s / secs).toFixed(0)} шаг/с`);
    sum = 0; cnt = 0; shown = s;
  }
}
const meanLoss = sum / Math.max(1, cnt);
const secs = (Date.now() - started) / 1000;
console.log(`готово: ${STEPS.toLocaleString('ru-RU')} шагов за ${secs.toFixed(0)} с, финальная ошибка ${meanLoss.toFixed(4)} (перплексия ${Math.exp(meanLoss).toFixed(1)})`);

/* ----------------------------------------------------------- сохранение */

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const buf = Buffer.alloc(W1.byteLength + b1.byteLength + W2.byteLength + b2.byteLength);
let off = 0;
for (const a of [W1, b1, W2, b2]) {
  Buffer.from(a.buffer, a.byteOffset, a.byteLength).copy(buf, off);
  off += a.byteLength;
}
fs.writeFileSync(OUT + '.bin', buf);
fs.writeFileSync(OUT + '.b64', buf.toString('base64'));
const sha = crypto.createHash('sha256').update(buf).digest('hex');

const samples = ['### README.md\n\n', 'GrapeScript Hub — ', 'const ', 'Модель ', 'нейросеть видит ']
  .map((seed) => ({ seed, text: generate(seed, 180, 0.7).slice(seed.length) }));

const manifest = {
  name: 'GrapeScript Neuro',
  build: new Date().toISOString(),
  arch: { type: 'char-mlp', ctx: C, hidden: H, vocab: V, activation: 'tanh', optimizer: 'adam' },
  params: C * V * H + H + H * V + V,
  steps: baseSteps + STEPS,
  loss: Number(meanLoss.toFixed(4)),
  perplexity: Number(Math.exp(meanLoss).toFixed(2)),
  trainSeconds: Math.round(secs),
  corpusChars: text.length,
  vocabChars: chars.join(''),
  layout: ['W1 ctx*V*H', 'b1 H', 'W2 H*V', 'b2 V'],
  bytes: buf.length,
  sha256: sha,
  samples,
};
fs.writeFileSync(OUT + '.json', JSON.stringify(manifest, null, 2));
console.log(`\nсохранено:\n  ${OUT}.bin  ${(buf.length / 1048576).toFixed(2)} МБ\n  ${OUT}.b64  ${(buf.length * 1.34 / 1048576).toFixed(2)} МБ\n  ${OUT}.json манифест`);
console.log(`sha256 ${sha}`);
for (const s of samples) console.log(`\n[${JSON.stringify(s.seed)}] ${s.text.replace(/\n/g, ' ⏎ ').slice(0, 220)}`);
