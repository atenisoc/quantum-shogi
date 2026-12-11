// 量子将棋 評価関数
// すべての項目を手番側視点のスコア（歩≒100）に変換する。重みは自己対戦で調整する前提の仮説値。
import { Position, NPIECE, NB, STEP, RAY, COUNTS, K, popcount8, attackedBy, PER } from "./rules";
import { Net, nnLogit } from "./nn";
import { Net2, nn2Out } from "./nn2";

export interface Weights {
  vU: number[];        // 成っていない駒種の価値
  vP: number[];        // 成駒の価値（元駒種で指定）
  handMul: number;     // 持ち駒倍率
  handUncBonus: number;// 未確定持ち駒の候補1つあたりの追加価値
  unc: number;         // 盤上未確定駒：候補1つあたり
  mob: number;         // 利き（移動可能先）1マスあたり
  kLoc: number;        // 王候補数 n に対する特定ペナルティ kLoc / n
  kLoc1?: number;      // 王が1枚に確定したときの追加ペナルティ
  kLoc2?: number;      // 王候補が2枚のときの追加ペナルティ
  kLoc1H?: number;     // 王が1枚に確定したとき、相手の持ち駒価値1000あたりの追加ペナルティ
  symLoc?: number;     // 1: 王特定ペナルティ(kLoc/n)には手番割増1.1を掛けない（手番バイアス除去）
  kDanger: number;     // 王候補（確率加重）への攻撃
  kDanger2: number;    // 同上の二次項（複数候補同時攻撃の非線形性）
  kDefMul: number;     // 味方の利きで守られている場合の倍率
  kEscape: number;     // 王確定時：安全な逃げ場1つあたり
  tempo: number;
  sinkIter: number;    // 周辺分布の反復回数（0 で残存枚数による単純重み付け）
  net?: Net;           // 評価ネット（手作り評価への補正）
  nnScale?: number;    // 補正ロジット→点数の倍率
  net2?: Net2;         // 評価ネット v2（07方式、探索評価を答えに学習した補正）
}

export const DEFAULT_WEIGHTS: Weights = {
  vU: [0, 1000, 850, 560, 500, 312, 320, 90],
  vP: [0, 1250, 1100, 0, 560, 560, 560, 560],
  handMul: 0.85,
  handUncBonus: 18,
  unc: 15,
  mob: 3,
  kLoc: 3000,
  kDanger: 1100,
  kDanger2: 900,
  kDefMul: 0.5,
  kEscape: 30,
  tempo: 25,
  sinkIter: 6,
};

/** 盤の種類ごとの重みの上書き（自己対戦で別に調整した値）。setVariant の後に applyVariantWeights を呼ぶ */
const BASE_WEIGHTS: Weights = JSON.parse(JSON.stringify(DEFAULT_WEIGHTS));
export const VARIANT_WEIGHTS: Record<string, Partial<Weights>> = {
  std9: {},
  mini5: {}, // MINI5_TUNED
};
export function applyVariantWeights(name: string) {
  const base: Weights = JSON.parse(JSON.stringify(BASE_WEIGHTS));
  Object.assign(DEFAULT_WEIGHTS, base, VARIANT_WEIGHTS[name] ?? {});
}

export interface Breakdown {
  material: number; hand: number; uncertainty: number; mobility: number;
  kingSafety: number; kingThreat: number; total: number;
  // 補助情報（解説用）
  kingCand: [number, number];
  kingProb: Float32Array; // 各駒が王である仮想確率
}

const PROB = new Float32Array(NPIECE * 8);
const ATT = [new Uint8Array(81), new Uint8Array(81)];
const MOB = new Int32Array(2);

/** 枚数制約に整合する周辺分布の近似（Sinkhorn反復）。確率は評価用の仮想分布で、ルール判定には使わない。 */
const CACHE_N = 4096;
const cacheKey = new Int32Array(CACHE_N * 2).fill(-1);
const cacheIt = new Int8Array(CACHE_N).fill(-1);
const cacheVal = new Float32Array(CACHE_N * 160);
export function marginals(p: Position, iters: number, out = PROB) {
  for (let side = 0; side < 2; side++) {
    const base = side * PER, end = base + PER, W8 = PER * 8;
    // 候補集合の並びでキャッシュ（収束はまれにしか起きないため高ヒット率）
    let h1 = (0x811c9dc5 ^ (side * 0x9e3779b9)) | 0, h2 = side + 1 + PER * 7;
    for (let i = base; i < end; i++) { const m = p.mask[i]; h1 = Math.imul(h1 ^ m, 16777619); h2 = (Math.imul(h2, 31) + m) | 0; }
    const slot = (h1 >>> 0) % CACHE_N;
    if (cacheKey[slot * 2] === h1 && cacheKey[slot * 2 + 1] === h2 && cacheIt[slot] === iters) {
      out.set(cacheVal.subarray(slot * 160, slot * 160 + W8), base * 8);
      continue;
    }
    for (let i = base; i < end; i++) {
      const m = p.mask[i];
      for (let k = 0; k < 8; k++) out[i * 8 + k] = m & (1 << k) ? COUNTS[k] : 0;
    }
    const n = Math.max(1, iters);
    for (let it = 0; it < n; it++) {
      for (let i = base; i < end; i++) {
        let s = 0;
        for (let k = 0; k < 8; k++) s += out[i * 8 + k];
        if (s > 0) for (let k = 0; k < 8; k++) out[i * 8 + k] /= s;
      }
      if (iters === 0) break;
      for (let k = 0; k < 8; k++) {
        let s = 0;
        for (let i = base; i < end; i++) s += out[i * 8 + k];
        if (s > 0) { const f = COUNTS[k] / s; for (let i = base; i < end; i++) out[i * 8 + k] *= f; }
      }
    }
    // 最終的に行正規化
    for (let i = base; i < end; i++) {
      let s = 0;
      for (let k = 0; k < 8; k++) s += out[i * 8 + k];
      if (s > 0) for (let k = 0; k < 8; k++) out[i * 8 + k] /= s;
    }
    cacheKey[slot * 2] = h1; cacheKey[slot * 2 + 1] = h2; cacheIt[slot] = iters;
    cacheVal.set(out.subarray(base * 8, base * 8 + W8), slot * 160);
  }
  return out;
}

/** 各陣営の潜在的な利き（いずれかの候補で到達可能なマス）。厳密収束済みなので「潜在的な利き」は実際に合法な捕獲手でもある。 */
export function attackMaps(p: Position) {
  ATT[0].fill(0); ATT[1].fill(0); MOB[0] = 0; MOB[1] = 0;
  const board = p.board, owner = p.owner;
  const seen = SEEN;
  for (let pc = 0; pc < NPIECE; pc++) {
    const from = p.sq[pc];
    if (from < 0) continue;
    const me = owner[pc];
    const nb = NB[me];
    const m = p.mask[pc], f = p.promo[pc];
    const step = STEP[f], ray = RAY[f];
    const att = ATT[me];
    stamp++;
    let mob = 0;
    for (let d = 0; d < 10; d++) {
      const sm = step[d] & m, rm = ray[d] & m;
      if (!(sm | rm)) continue;
      let t = nb[from * 10 + d];
      if (t < 0) continue;
      if (seen[t] !== stamp) { seen[t] = stamp; att[t]++; if (board[t] < 0 || owner[board[t]] !== me) mob++; }
      if (rm && board[t] < 0) {
        for (;;) {
          t = nb[t * 10 + d];
          if (t < 0) break;
          if (seen[t] !== stamp) { seen[t] = stamp; att[t]++; if (board[t] < 0 || owner[board[t]] !== me) mob++; }
          if (board[t] >= 0) break;
        }
      }
    }
    MOB[me] += mob;
  }
  return ATT;
}
const SEEN = new Int32Array(81);
let stamp = 0;

export function evaluate(p: Position, w: Weights = DEFAULT_WEIGHTS, bd?: Breakdown): number {
  const prob = marginals(p, w.sinkIter);
  const useMaps = w.mob !== 0;
  if (useMaps) attackMaps(p); else { MOB[0] = 0; MOB[1] = 0; }
  const att = (side: number, sq: number) => (useMaps ? ATT[side][sq] > 0 : attackedBy(p, sq, side));
  const mat = [0, 0], hand = [0, 0], unc = [0, 0], ks = [0, 0], kl = [0, 0];
  const kc: [number, number] = [0, 0];
  for (let i = 0; i < NPIECE; i++) {
    const o = p.owner[i];
    const m = p.mask[i];
    let v = 0;
    const vt = p.promo[i] ? w.vP : w.vU;
    for (let k = 1; k < 8; k++) v += prob[i * 8 + k] * vt[k];
    const pc = popcount8[m];
    if (p.sq[i] < 0) {
      hand[o] += v * w.handMul + (pc - 1) * w.handUncBonus;
    } else {
      mat[o] += v;
      if (pc > 1) unc[o] += (pc - 1) * w.unc;
    }
    if (m & 1) kc[p.side0[i]]++;
  }
  // 王の安全性：王候補ごとに「王である仮想確率 × 攻撃されているか」
  for (let s = 0; s < 2; s++) {
    const opp = s ^ 1;
    let danger = 0;
    for (let i = s * PER; i < s * PER + PER; i++) {
      if (!(p.mask[i] & 1)) continue;
      const sq = p.sq[i];
      if (sq < 0) continue;
      const pk = prob[i * 8 + K];
      if (att(opp, sq)) danger += pk * (att(s, sq) ? w.kDefMul : 1);
      if (p.mask[i] === 1 && w.kEscape) {
        // 確定王：安全な隣接マス
        let esc = 0;
        const nb = NB[s];
        for (let d = 0; d < 8; d++) {
          const t = nb[sq * 10 + d];
          if (t < 0) continue;
          const o = p.board[t];
          if (o >= 0 && p.owner[o] === s) continue;
          if (!att(opp, t)) esc++;
        }
        danger -= esc * w.kEscape / w.kDanger;
      }
    }
    if (danger < 0) danger = 0;
    const n = Math.max(1, kc[s]);
    kl[s] = -(w.kLoc / n) - (n === 1 ? (w.kLoc1 ?? 0) + (w.kLoc1H ?? 0) * Math.max(0, hand[s ^ 1]) / 1000 : n === 2 ? (w.kLoc2 ?? 0) : 0);
    ks[s] = kl[s] - w.kDanger * danger - w.kDanger2 * danger * danger;
  }
  const me = p.turn, op = me ^ 1;
  const material = mat[me] - mat[op];
  const handD = hand[me] - hand[op];
  const uncD = unc[me] - unc[op];
  const mobD = (MOB[me] - MOB[op]) * w.mob;
  // 手番側の脅威はより実現しやすいので、相手の王への攻撃は少し割増
  const kingSafety = ks[me];
  const kingThreat = w.symLoc ? -kl[op] - (ks[op] - kl[op]) * 1.1 : -ks[op] * 1.1;
  const nnAdj = (w.net ? (w.nnScale ?? 2350) * nnLogit(p, w.net) : 0) + (w.net2 ? Math.max(-3000, Math.min(3000, w.net2.K * nn2Out(p, w.net2))) : 0);
  const total = Math.round(material + handD + uncD + mobD + kingSafety + kingThreat + w.tempo + nnAdj);
  if (bd) {
    bd.material = Math.round(material); bd.hand = Math.round(handD); bd.uncertainty = Math.round(uncD);
    bd.mobility = Math.round(mobD); bd.kingSafety = Math.round(kingSafety); bd.kingThreat = Math.round(kingThreat);
    bd.total = total; bd.kingCand = kc;
    bd.kingProb = new Float32Array(NPIECE);
    for (let i = 0; i < NPIECE; i++) bd.kingProb[i] = prob[i * 8 + K];
  }
  return total;
}

export function newBreakdown(): Breakdown {
  return { material: 0, hand: 0, uncertainty: 0, mobility: 0, kingSafety: 0, kingThreat: 0, total: 0, kingCand: [0, 0], kingProb: new Float32Array(NPIECE) };
}
