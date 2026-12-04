// 量子将棋 小型評価ネット（手番側視点）
// 入力：盤上駒ごとに (自/敵, マス, 候補駒種または成駒種) の疎特徴（値=1/候補数）＋元陣営違いフラグ
//       持ち駒の候補分布、王候補数。左右反転で学習データを増やす前提で、マスは手番側から見た座標に変換する。
import { Position, NPIECE, popcount8 } from "./rules";

export const NN_BOARD = 2 * 81 * 17; // rel(2) × sq(81) × [unpromo8, promo8, turned1]
export const NN_HAND = 2 * 10;        // rel × [候補8, 枚数, 元陣営違い枚数]
export const NN_GLOBAL = 4;           // 自/敵 王候補数/20, 1/王候補数
export const NN_INPUT = NN_BOARD + NN_HAND + NN_GLOBAL;
export const NN_MAXACT = 512;

export interface Net { h1: number; h2: number; W1: Float32Array; b1: Float32Array; W2: Float32Array; b2: Float32Array; W3: Float32Array; b3: number; }

/** 疎特徴を書き出し、個数を返す。mirror=true で左右反転 */
export function nnFeatures(p: Position, idx: Int32Array, val: Float32Array, mirror = false): number {
  let n = 0;
  const me = p.turn;
  const hand = HAND_BUF; hand.fill(0);
  const kc = [0, 0];
  for (let i = 0; i < NPIECE; i++) {
    const m = p.mask[i];
    if (m & 1) kc[p.side0[i] === me ? 0 : 1]++;
    const rel = p.owner[i] === me ? 0 : 1;
    const pc = popcount8[m];
    const v = 1 / pc;
    if (p.sq[i] >= 0) {
      let sq = me === 0 ? p.sq[i] : 80 - p.sq[i];
      if (mirror) sq = ((sq / 9) | 0) * 9 + (8 - (sq % 9));
      const base = (rel * 81 + sq) * 17;
      const off = p.promo[i] ? 8 : 0;
      for (let k = 0; k < 8; k++) if (m & (1 << k)) { idx[n] = base + off + k; val[n++] = v; }
      if (p.side0[i] !== p.owner[i]) { idx[n] = base + 16; val[n++] = 1; }
    } else {
      const hb = rel * 10;
      for (let k = 0; k < 8; k++) if (m & (1 << k)) hand[hb + k] += v;
      hand[hb + 8] += 1;
      if (p.side0[i] !== p.owner[i]) hand[hb + 9] += 1;
    }
  }
  for (let j = 0; j < NN_HAND; j++) if (hand[j]) { idx[n] = NN_BOARD + j; val[n++] = j % 10 >= 8 ? hand[j] / 4 : hand[j] / 2; }
  idx[n] = NN_BOARD + NN_HAND + 0; val[n++] = kc[0] / 20;
  idx[n] = NN_BOARD + NN_HAND + 1; val[n++] = kc[1] / 20;
  idx[n] = NN_BOARD + NN_HAND + 2; val[n++] = 1 / Math.max(1, kc[0]);
  idx[n] = NN_BOARD + NN_HAND + 3; val[n++] = 1 / Math.max(1, kc[1]);
  return n;
}
const HAND_BUF = new Float32Array(NN_HAND);
const IDX = new Int32Array(NN_MAXACT), VAL = new Float32Array(NN_MAXACT);
let H1 = new Float32Array(64), H2 = new Float32Array(32);

/** ネット出力（ロジット：手番側の勝ちやすさ） */
export function nnLogit(p: Position, net: Net): number {
  const n = nnFeatures(p, IDX, VAL);
  const { h1, h2, W1, b1, W2, b2, W3 } = net;
  if (H1.length !== h1) H1 = new Float32Array(h1);
  if (H2.length !== h2) H2 = new Float32Array(h2);
  H1.set(b1);
  for (let j = 0; j < n; j++) {
    const row = IDX[j] * h1, v = VAL[j];
    for (let u = 0; u < h1; u++) H1[u] += W1[row + u] * v;
  }
  for (let u = 0; u < h1; u++) { const x = H1[u]; H1[u] = x < 0 ? 0 : x > 1 ? 1 : x; } // clipped ReLU
  for (let o = 0; o < h2; o++) {
    let s = b2[o];
    const r = o * h1;
    for (let u = 0; u < h1; u++) s += W2[r + u] * H1[u];
    H2[o] = s < 0 ? 0 : s > 1 ? 1 : s;
  }
  let out = net.b3;
  for (let o = 0; o < h2; o++) out += W3[o] * H2[o];
  return out;
}

export function loadNet(j: { h1: number; h2: number; W1: number[]; b1: number[]; W2: number[]; b2: number[]; W3: number[]; b3: number }): Net {
  return { h1: j.h1, h2: j.h2, W1: Float32Array.from(j.W1), b1: Float32Array.from(j.b1), W2: Float32Array.from(j.W2), b2: Float32Array.from(j.b2), W3: Float32Array.from(j.W3), b3: j.b3 };
}
