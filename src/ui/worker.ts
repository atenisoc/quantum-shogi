// 思考エンジン Web Worker
import { Position, setVariant, setUchifu } from "../engine/rules";
declare const VARIANT_NAME: string;
setVariant(VARIANT_NAME);
import { Searcher } from "../engine/search";
import { applyVariantWeights, DEFAULT_WEIGHTS, Weights } from "../engine/eval";
import { loadNet2Packed, nn2Reset } from "../engine/nn2";
import { NN2_META, NN2_B64 } from "../engine/nn2_weights";
applyVariantWeights(VARIANT_NAME);
// 9×9以外のビルドでは重みを同梱しない（esbuild が定数で畳み込む）
const NN_SRC = VARIANT_NAME === "std9" ? { meta: NN2_META, b64: NN2_B64 } : null;
// 評価ネット v2（9×9の「つよい」用）。初回使用時に展開
let nnWeights: Weights | null = null;
function weightsFor(nn: boolean): Weights {
  if (!nn || !NN_SRC) return DEFAULT_WEIGHTS;
  if (!nnWeights) nnWeights = { ...DEFAULT_WEIGHTS, net2: loadNet2Packed(NN_SRC.meta as any, NN_SRC.b64) };
  return nnWeights;
}

const searcher = new Searcher(19);
let lastNN: boolean | null = null;
self.onmessage = (e: MessageEvent) => {
  const { id, moves, timeMs, soft, uchifu, nn } = e.data as { id: number; moves: number[]; timeMs: number; soft: number; uchifu?: boolean; nn?: boolean };
  setUchifu(uchifu !== false);
  if (lastNN !== !!nn) { searcher.clear(); lastNN = !!nn; } // 評価が変わるので置換表を捨てる
  const p = Position.initial();
  for (const m of moves) p.make(m);
  if (nn) nn2Reset(); // 1探索ごとに差分の蓄積を作り直す
  const res = searcher.search(p, {
    timeMs,
    weights: weightsFor(!!nn),
    onIter: (info) => (self as any).postMessage({ id, type: "iter", info }),
  });
  let best = res.best;
  // 低レベル用：評価差 soft 以内の手からランダムに選ぶ
  if (soft > 0 && res.rootScores.length > 1 && Math.abs(res.score) < 20000) {
    const cand = res.rootScores.filter((r) => r.score >= res.rootScores[0].score - soft && r.score > -20000);
    if (cand.length) best = cand[Math.floor(Math.random() * cand.length)].move;
  }
  (self as any).postMessage({ id, type: "done", result: { ...res, best, rootScores: res.rootScores.slice(0, 8) } });
};
