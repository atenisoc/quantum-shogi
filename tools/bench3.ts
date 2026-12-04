import { Position } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
const p = Position.initial();
const s = new Searcher(20);
s.search(p, { timeMs: 60000, maxDepth: 2 });
console.log(JSON.stringify((s as any).stat));
