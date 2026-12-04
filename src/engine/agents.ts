// 比較用AI群
import { Position, mvTo, bit, K, popcount8, mvMask } from "./rules";
import { Searcher, SearchOptions, SearchResult } from "./search";
import { Weights, DEFAULT_WEIGHTS } from "./eval";

export interface Agent {
  name: string;
  choose(p: Position, rng: () => number): { move: number; result?: SearchResult };
}

export function randomAgent(): Agent {
  const ms: number[] = [];
  return {
    name: "Random",
    choose(p, rng) { p.generate(ms); return { move: ms[Math.floor(rng() * ms.length)] }; },
  };
}

/** 駒取り優先AI：王取り > 価値の高い候補を持つ駒を取る > ランダム */
export function captureAgent(): Agent {
  const ms: number[] = [];
  const v = DEFAULT_WEIGHTS.vU;
  return {
    name: "Capture",
    choose(p, rng) {
      p.generate(ms);
      let best: number[] = [], bs = -1;
      for (const m of ms) {
        const t = p.board[mvTo(m)];
        let s = 0;
        if (t >= 0) {
          if (p.mask[t] === bit(K)) return { move: m };
          for (let k = 1; k < 8; k++) if (p.mask[t] & (1 << k)) s = Math.max(s, v[k]);
          s += 1;
        }
        if (s > bs) { bs = s; best = [m]; } else if (s === bs) best.push(m);
      }
      return { move: best[Math.floor(rng() * best.length)] };
    },
  };
}

export function searchAgent(name: string, opt: SearchOptions, ttBits = 18): Agent {
  const s = new Searcher(ttBits);
  return {
    name,
    choose(p) {
      const q = p.clone(); // 履歴は千日手判定のため呼び出し側で管理
      copyHistory(p, q);
      const r = s.search(q, opt);
      return { move: r.best, result: r };
    },
  };
}

function copyHistory(src: Position, dst: Position) {
  // 千日手判定用に履歴を移す
  const n = src.ply;
  dst.ply = 0;
  // dst は clone() で ply=0。履歴配列を src の末尾から詰め直す
  const keep = Math.min(n, 200);
  for (let i = 0; i <= keep; i++) { dst.histHi[i] = src.histHi[n - keep + i]; dst.histLo[i] = src.histLo[n - keep + i]; }
  (dst as any).plyBase = keep;
  dst.ply = keep;
}

export function materialOnlyWeights(): Weights {
  return { ...DEFAULT_WEIGHTS, unc: 0, mob: 0, kLoc: 0, kDanger: 0, kDanger2: 0, kEscape: 0, handUncBonus: 0, handMul: 1, sinkIter: 0 };
}
void popcount8; void mvMask;
