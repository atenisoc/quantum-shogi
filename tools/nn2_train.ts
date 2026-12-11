// 評価ネット v2 の学習（JSのみ、CPU）。かさね将棋の trainjs.js を量子将棋の特徴に合わせたもの。
// 使い方: node build/nn2_train.js 入力1.bin[,入力2.bin...] 出力.json [エポック=12] [H=64] [L2=32]
// 環境変数: QTH=150（静かさの閾値）, K=自動（評価値→ロジットの割る数）
import * as fs from "fs";
import { Position } from "../src/engine/rules";
import { nn2Features, NN2_ROWS, NN2_DENSE } from "../src/engine/nn2";

const [src, out] = process.argv.slice(2, 4);
const EP = +(process.argv[4] ?? 12), H = +(process.argv[5] ?? 64), L2 = +(process.argv[6] ?? 32);
const QTH = +(process.env.QTH ?? 150), LR = 1e-3, WD = 0.1, BS = 256;
const REC = 168;
let rnd = 12345; const rand = () => (rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const randn = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

// 読み込み＋静かな局面の抽出
type Row = { snap: Int8Array; sc: number; st: number; res: number };
const raw: Row[] = [];
let all = 0;
for (const f of src.split(",")) {
  const b = fs.readFileSync(f);
  for (let o = 0; o + REC <= b.length; o += REC) {
    all++;
    const sc = b.readInt16LE(o + 161), st = b.readInt16LE(o + 163), qs = b.readInt16LE(o + 165), res = b.readInt8(o + 167);
    if (Math.abs(sc) > 8000 || Math.abs(qs - st) > QTH) continue;
    raw.push({ snap: new Int8Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + 161)), sc, st, res });
  }
}
console.log(`局面 ${all} → 静か ${raw.length}`);
// K（評価値→ロジット）：探索評価が勝敗をいちばんよく当てる値を選ぶ
let K = +(process.env.K ?? 0);
if (!K) {
  let bestK = 1500, bestL = Infinity;
  for (const k of [800, 1200, 1800, 2700, 3300, 4000, 5000, 6500, 8000]) {
    let L = 0, n = 0;
    for (const r of raw) { if (r.res === 0) continue; const p = 1 / (1 + Math.exp(-r.sc / k)); const y = r.res > 0 ? 1 : 0; L -= y * Math.log(p + 1e-9) + (1 - y) * Math.log(1 - p + 1e-9); n++; }
    if (L / n < bestL) { bestL = L / n; bestK = k; }
  }
  K = bestK; console.log(`K=${K}（勝敗との対数損失 ${bestL.toFixed(4)}）`);
}
// 特徴化（左右反転で2倍）
const p = Position.initial();
const rowsBuf = new Int32Array(64), dBuf = new Float32Array(NN2_DENSE);
const N = raw.length * 2;
const off = new Int32Array(N + 1), dense = new Float32Array(N * NN2_DENSE), tgt = new Float32Array(N), lin = new Float32Array(N);
const idxA: number[] = [];
for (let r = 0; r < raw.length; r++) {
  p.loadSnapshot(raw[r].snap);
  for (let m = 0; m < 2; m++) {
    const R = r * 2 + m;
    const n = nn2Features(p, rowsBuf, dBuf, m === 1);
    for (let k = 0; k < n; k++) idxA.push(rowsBuf[k]);
    off[R + 1] = idxA.length;
    dense.set(dBuf, R * NN2_DENSE);
    tgt[R] = 1 / (1 + Math.exp(-raw[r].sc / K)); lin[R] = raw[r].st / K;
  }
}
const idx = Int32Array.from(idxA);
raw.length = 0;
const NIN = NN2_ROWS, HW = NN2_DENSE;
const P: Record<string, Float32Array> = {}, M: Record<string, Float32Array> = {}, V: Record<string, Float32Array> = {};
const mk = (name: string, n: number, init: (i: number) => number) => { P[name] = new Float32Array(n); M[name] = new Float32Array(n); V[name] = new Float32Array(n); for (let i = 0; i < n; i++) P[name][i] = init(i); };
mk("emb", NIN * H, () => randn() * 0.05);
mk("hw", H * HW, () => (rand() * 2 - 1) / Math.sqrt(HW)); mk("hb", H, () => (rand() * 2 - 1) / Math.sqrt(HW));
mk("w2", L2 * H, () => (rand() * 2 - 1) / Math.sqrt(H)); mk("b2", L2, () => (rand() * 2 - 1) / Math.sqrt(H));
mk("w3", L2 * L2, () => (rand() * 2 - 1) / Math.sqrt(L2)); mk("b3", L2, () => (rand() * 2 - 1) / Math.sqrt(L2));
mk("w4", L2, () => 0); mk("b4", 1, () => 0);
const G: Record<string, Float32Array> = {}; for (const k in P) if (k !== "emb") G[k] = new Float32Array(P[k].length);
const gEmb = new Map<number, Float32Array>();
const acc = new Float32Array(H), z = new Float32Array(H), a2 = new Float32Array(L2), a3 = new Float32Array(L2), d3 = new Float32Array(L2), d2 = new Float32Array(L2), dz = new Float32Array(H);
function fwd(r: number) {
  const { emb, hw, hb, w2, b2, w3, b3, w4, b4 } = P;
  acc.set(hb);
  for (let j = 0; j < HW; j++) { const v = dense[r * HW + j]; if (v) for (let i = 0; i < H; i++) acc[i] += hw[i * HW + j] * v; }
  for (let k = off[r]; k < off[r + 1]; k++) { const b = idx[k] * H; for (let i = 0; i < H; i++) acc[i] += emb[b + i]; }
  for (let i = 0; i < H; i++) z[i] = acc[i] < 0 ? 0 : acc[i] > 1 ? 1 : acc[i];
  for (let o = 0; o < L2; o++) { let v = b2[o]; for (let i = 0; i < H; i++) v += w2[o * H + i] * z[i]; a2[o] = v < 0 ? 0 : v > 1 ? 1 : v; }
  for (let o = 0; o < L2; o++) { let v = b3[o]; for (let i = 0; i < L2; i++) v += w3[o * L2 + i] * a2[i]; a3[o] = v < 0 ? 0 : v > 1 ? 1 : v; }
  let v = b4[0]; for (let i = 0; i < L2; i++) v += w4[i] * a3[i];
  return 1 / (1 + Math.exp(-(lin[r] + v)));
}
function bwd(r: number, g: number) {
  const { w2, w3, w4 } = P;
  G.b4[0] += g;
  for (let i = 0; i < L2; i++) { G.w4[i] += g * a3[i]; d3[i] = (a3[i] > 0 && a3[i] < 1) ? g * w4[i] : 0; }
  d2.fill(0);
  for (let o = 0; o < L2; o++) { const d = d3[o]; if (!d) continue; G.b3[o] += d; for (let i = 0; i < L2; i++) { G.w3[o * L2 + i] += d * a2[i]; d2[i] += d * w3[o * L2 + i]; } }
  for (let i = 0; i < L2; i++) if (!(a2[i] > 0 && a2[i] < 1)) d2[i] = 0;
  dz.fill(0);
  for (let o = 0; o < L2; o++) { const d = d2[o]; if (!d) continue; G.b2[o] += d; for (let i = 0; i < H; i++) { G.w2[o * H + i] += d * z[i]; dz[i] += d * w2[o * H + i]; } }
  for (let i = 0; i < H; i++) if (!(acc[i] > 0 && acc[i] < 1)) dz[i] = 0;
  for (let i = 0; i < H; i++) G.hb[i] += dz[i];
  for (let j = 0; j < HW; j++) { const v = dense[r * HW + j]; if (v) for (let i = 0; i < H; i++) G.hw[i * HW + j] += dz[i] * v; }
  for (let k = off[r]; k < off[r + 1]; k++) { const row = idx[k]; let gr = gEmb.get(row); if (!gr) { gr = new Float32Array(H); gEmb.set(row, gr); } for (let i = 0; i < H; i++) gr[i] += dz[i]; }
}
const b1 = 0.9, b2c = 0.999, eps = 1e-8; let step = 0;
function adam(p: Float32Array, m: Float32Array, v: Float32Array, g: number, i: number, lr: number, bc1: number, bc2: number) { m[i] = b1 * m[i] + (1 - b1) * g; v[i] = b2c * v[i] + (1 - b2c) * g * g; p[i] -= lr * (m[i] / bc1 / (Math.sqrt(v[i] / bc2) + eps) + WD * p[i]); }
// 検証用は局面単位（左右反転の組を同じ側に）
const NP = N / 2;
const permP = Int32Array.from({ length: NP }, (_, i) => i);
for (let i = NP - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [permP[i], permP[j]] = [permP[j], permP[i]]; }
const nvalP = Math.floor(NP / 20);
const val: number[] = [], trnA: number[] = [];
for (let i = 0; i < NP; i++) { const r = permP[i]; (i < nvalP ? val : trnA).push(r * 2, r * 2 + 1); }
const trn = Int32Array.from(trnA);
let base = 0; for (const r of val) { const p0 = 1 / (1 + Math.exp(-lin[r])); const d = p0 - tgt[r]; base += d * d; }
console.log(`rows ${N} 検証 ${val.length}  手作り評価のみの検証誤差 ${(base / val.length).toFixed(5)}`);
const t0 = Date.now();
let bestVal = Infinity, bestP: Record<string, Float32Array> | null = null;
for (let ep = 0; ep < EP; ep++) {
  const lr = LR * 0.5 * (1 + Math.cos(Math.PI * ep / EP));
  for (let i = trn.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = trn[i]; trn[i] = trn[j]; trn[j] = t; }
  let tl = 0;
  for (let s = 0; s < trn.length; s += BS) {
    const e = Math.min(trn.length, s + BS), n = e - s;
    for (const k in G) G[k].fill(0); gEmb.clear();
    for (let q = s; q < e; q++) { const r = trn[q], pr = fwd(r), d = pr - tgt[r]; tl += d * d; bwd(r, 2 * d * pr * (1 - pr) / n); }
    step++; const bc1 = 1 - Math.pow(b1, step), bc2 = 1 - Math.pow(b2c, step);
    for (const k in G) { const pp = P[k], m = M[k], v = V[k], g = G[k]; for (let i = 0; i < pp.length; i++) adam(pp, m, v, g[i], i, lr, bc1, bc2); }
    const pe = P.emb, me = M.emb, ve = V.emb;
    for (const [row, gr] of gEmb) { const b = row * H; for (let i = 0; i < H; i++) adam(pe, me, ve, gr[i], b + i, lr, bc1, bc2); }
  }
  let vl = 0; for (const r of val) { const d = fwd(r) - tgt[r]; vl += d * d; }
  vl /= val.length;
  console.log(`ep ${ep} train ${(tl / trn.length).toFixed(5)} val ${vl.toFixed(5)} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (vl < bestVal) { bestVal = vl; bestP = {}; for (const k in P) bestP[k] = P[k].slice(); }
}
const A = (a: Float32Array) => Array.from(a, x => Math.round(x * 1e5) / 1e5);
const BP = bestP!;
fs.writeFileSync(out, JSON.stringify({ H, L2, K, emb: A(BP.emb), hw: A(BP.hw), hb: A(BP.hb), w2: A(BP.w2), b2: A(BP.b2), w3: A(BP.w3), b3: A(BP.b3), w4: A(BP.w4), b4: BP.b4[0] }));
console.log(`saved ${out}  最良の検証誤差 ${bestVal.toFixed(5)}（手作りのみ ${(base / val.length).toFixed(5)}）`);
