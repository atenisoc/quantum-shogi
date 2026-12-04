import { Position, setVariant, moveToString } from "../src/engine/rules";
import { Searcher, scoreToString } from "../src/engine/search";
setVariant("mini5");
const p = Position.initial();
const s = new Searcher(19);
for (const t of [300, 1000, 2000]) {
  s.clear();
  const r = s.search(p, { timeMs: t });
  console.log(`${t}ms: depth=${r.completedDepth} nodes=${r.nodes} best=${moveToString(p, r.best)} score=${scoreToString(r.score)}`);
}
