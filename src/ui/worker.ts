// 思考エンジン Web Worker
import { Position, setVariant, setUchifu } from "../engine/rules";
declare const VARIANT_NAME: string;
setVariant(VARIANT_NAME);
import { Searcher } from "../engine/search";

const searcher = new Searcher(19);
self.onmessage = (e: MessageEvent) => {
  const { id, moves, timeMs, soft, uchifu } = e.data as { id: number; moves: number[]; timeMs: number; soft: number; uchifu?: boolean };
  setUchifu(uchifu !== false);
  const p = Position.initial();
  for (const m of moves) p.make(m);
  const res = searcher.search(p, {
    timeMs,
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
