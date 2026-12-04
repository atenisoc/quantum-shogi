import { Position, moveToString } from "../src/engine/rules";
import { Searcher, scoreToString } from "../src/engine/search";
const p = Position.initial();
const s = new Searcher(20);
const r = s.search(p, { timeMs: 60000, maxDepth: 3, onIter: (i) => console.log(`  d${i.depth} ${scoreToString(i.score)} nodes=${i.nodes} ${i.timeMs}ms pv=${i.pv.map(m=>m).length}`) });
console.log(moveToString(p, r.best));
