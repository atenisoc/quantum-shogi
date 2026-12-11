// 量子将棋 評価ネット v2（07方式：手作り評価への補正、答えは探索評価）
// 速度重視の入力：盤上の駒1枚につき特徴1つ（手番側から見た 自/敵 × マス × 状態クラス）＋少数の密な入力。
// 出力 out は「ロジットの補正」。評価値への補正は K × out（K は学習時のスケール）。
import { Position, NPIECE, popcount8, singleKind, K as KING } from "./rules";

export const NN2_CLS = 26;
export const NN2_ROWS = 2 * 81 * NN2_CLS;
export const NN2_DENSE = 24;

export interface Net2 {
  H: number; L2: number; K: number;
  emb: Float32Array; hw: Float32Array; hwT: Float32Array; hb: Float32Array;
  w2: Float32Array; b2: Float32Array; w3: Float32Array; b3: Float32Array; w4: Float32Array; b4: number;
}

/** 駒の状態クラス（0..25） */
export function pieceClass(mask: number, promo: number): number {
  const pc = popcount8[mask];
  if (pc === 1) return (promo ? 8 : 0) + singleKind[mask];
  if (promo) return pc === 2 ? 24 : 25;
  const hasK = mask & (1 << KING) ? 0 : 4;
  const b = pc === 2 ? 0 : pc <= 4 ? 1 : pc <= 7 ? 2 : 3;
  return 16 + hasK + b;
}

/** 特徴を書き出す。rows に盤上特徴の行番号、dense に密な入力。戻り値は行数。mirror=true で左右反転 */
export function nn2Features(p: Position, rows: Int32Array, dense: Float32Array, mirror = false): number {
  const me = p.turn;
  let n = 0;
  dense.fill(0);
  let kc0 = 0, kc1 = 0;
  for (let i = 0; i < NPIECE; i++) {
    const m = p.mask[i];
    if (m & 1) { if (p.side0[i] === me) kc0++; else kc1++; }
    const rel = p.owner[i] === me ? 0 : 1;
    const s = p.sq[i];
    if (s >= 0) {
      let sq = me === 0 ? s : 80 - s;
      if (mirror) sq = ((sq / 9) | 0) * 9 + (8 - (sq % 9));
      rows[n++] = (rel * 81 + sq) * NN2_CLS + pieceClass(m, p.promo[i]);
    } else {
      const pc = popcount8[m], b = rel * 10;
      for (let k = 0; k < 8; k++) if (m & (1 << k)) dense[b + k] += 0.5 / pc;
      dense[b + 8] += 0.25;
      if (pc === 1) dense[b + 9] += 0.25;
    }
  }
  dense[20] = kc0 / 20; dense[21] = kc1 / 20; dense[22] = 1 / Math.max(1, kc0); dense[23] = 1 / Math.max(1, kc1);
  return n;
}

const DENSE = new Float32Array(NN2_DENSE);
let ACC = new Float32Array(64), A2 = new Float32Array(32), A3 = new Float32Array(32);
// 差分更新用：視点（手番0/1）ごとに、直前に評価した局面の駒ごとの行と第1層の和（盤上分）を保持
const CUR = new Int32Array(NPIECE);
let LAST: Int32Array[] = [new Int32Array(NPIECE).fill(-1), new Int32Array(NPIECE).fill(-1)];
let BOARDACC: Float32Array[] = [new Float32Array(64), new Float32Array(64)];
let LASTNET: Net2 | null = null;

function resetAcc(net: Net2) {
  LASTNET = net;
  BOARDACC = [new Float32Array(net.H), new Float32Array(net.H)];
  LAST = [new Int32Array(NPIECE).fill(-1), new Int32Array(NPIECE).fill(-1)];
}

/** ネットの補正ロジット（盤上部分は直前の評価局面との差分だけ加減） */
export function nn2Out(p: Position, net: Net2): number {
  if (net !== LASTNET) resetAcc(net);
  const me = p.turn;
  const { H, L2, emb, hwT, hb, w2, b2, w3, b3, w4 } = net;
  if (ACC.length !== H) ACC = new Float32Array(H);
  if (A2.length !== L2) { A2 = new Float32Array(L2); A3 = new Float32Array(L2); }
  // 駒ごとの行と密な入力
  DENSE.fill(0);
  let kc0 = 0, kc1 = 0;
  for (let i = 0; i < NPIECE; i++) {
    const m = p.mask[i];
    if (m & 1) { if (p.side0[i] === me) kc0++; else kc1++; }
    const rel = p.owner[i] === me ? 0 : 1;
    const s = p.sq[i];
    if (s >= 0) {
      const sq = me === 0 ? s : 80 - s;
      CUR[i] = (rel * 81 + sq) * NN2_CLS + pieceClass(m, p.promo[i]);
    } else {
      CUR[i] = -1;
      const pc = popcount8[m], b = rel * 10;
      for (let k = 0; k < 8; k++) if (m & (1 << k)) DENSE[b + k] += 0.5 / pc;
      DENSE[b + 8] += 0.25;
      if (pc === 1) DENSE[b + 9] += 0.25;
    }
  }
  DENSE[20] = kc0 / 20; DENSE[21] = kc1 / 20; DENSE[22] = 1 / Math.max(1, kc0); DENSE[23] = 1 / Math.max(1, kc1);
  const last = LAST[me], bacc = BOARDACC[me];
  for (let i = 0; i < NPIECE; i++) {
    const c = CUR[i], l = last[i];
    if (c === l) continue;
    if (l >= 0) { const b = l * H; for (let u = 0; u < H; u++) bacc[u] -= emb[b + u]; }
    if (c >= 0) { const b = c * H; for (let u = 0; u < H; u++) bacc[u] += emb[b + u]; }
    last[i] = c;
  }
  for (let u = 0; u < H; u++) ACC[u] = hb[u] + bacc[u];
  for (let j = 0; j < NN2_DENSE; j++) {
    const v = DENSE[j]; if (!v) continue;
    const b = j * H;
    for (let u = 0; u < H; u++) ACC[u] += hwT[b + u] * v;
  }
  for (let u = 0; u < H; u++) { const x = ACC[u]; ACC[u] = x < 0 ? 0 : x > 1 ? 1 : x; }
  for (let o = 0; o < L2; o++) {
    let v = b2[o]; const r = o * H;
    for (let u = 0; u < H; u++) v += w2[r + u] * ACC[u];
    A2[o] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  for (let o = 0; o < L2; o++) {
    let v = b3[o]; const r = o * L2;
    for (let u = 0; u < L2; u++) v += w3[r + u] * A2[u];
    A3[o] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  let out = net.b4;
  for (let u = 0; u < L2; u++) out += w4[u] * A3[u];
  return out;
}

/** 差分の蓄積をリセット（探索ごとに呼ぶと float32 の誤差が溜まらない） */
export function nn2Reset() { LASTNET = null; }

/** 差分なしの素直な計算（検算用） */
export function nn2OutFull(p: Position, net: Net2): number { resetAcc(net); return nn2Out(p, net); }

export function loadNet2(j: any): Net2 {
  const F = (a: number[]) => Float32Array.from(a);
  const hw = F(j.hw), hwT = new Float32Array(hw.length);
  for (let i = 0; i < j.H; i++) for (let k = 0; k < NN2_DENSE; k++) hwT[k * j.H + i] = hw[i * NN2_DENSE + k];
  return { H: j.H, L2: j.L2, K: j.K, emb: F(j.emb), hw, hwT, hb: F(j.hb), w2: F(j.w2), b2: F(j.b2), w3: F(j.w3), b3: F(j.b3), w4: F(j.w4), b4: j.b4 };
}

/** int16 量子化した重み（nn2_pack の出力）から復元 */
export function loadNet2Packed(meta: { H: number; L2: number; K: number; b4: number; parts: { key: string; scale: number; n: number }[] }, b64: string): Net2 {
  const bin = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
  const j: any = { H: meta.H, L2: meta.L2, K: meta.K, b4: meta.b4 };
  let o = 0;
  for (const p of meta.parts) {
    const a = new Array(p.n);
    for (let i = 0; i < p.n; i++) { const c = bin.charCodeAt(o + 2 * i) | (bin.charCodeAt(o + 2 * i + 1) << 8); a[i] = (c > 32767 ? c - 65536 : c) * p.scale; }
    o += 2 * p.n; j[p.key] = a;
  }
  return loadNet2(j);
}
