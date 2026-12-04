import { Position, moveToString } from "../src/engine/rules";
import { Searcher, scoreToString } from "../src/engine/search";
import { evaluate } from "../src/engine/eval";
const p = Position.initial();
let t0 = Date.now(); let n = 0;
while (Date.now() - t0 < 1000) { evaluate(p); n++; }
console.log("eval/s", n);
const s = new Searcher(20);
for (const t of [300, 1000, 3000]) {
  s.clear();
  const r = s.search(p, { timeMs: t, onIter: (i) => console.log(`  d${i.depth} ${scoreToString(i.score)} nodes=${i.nodes} ${i.timeMs}ms pv=${i.pv.length}`) });
  console.log(t, "ms ->", moveToString(p, r.best), "depth", r.completedDepth, "nodes", r.nodes, "nps", Math.round(r.nodes / (r.timeMs / 1000)));
}
