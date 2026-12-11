// 差分更新と素直な計算の一致確認＋探索中の速さ（ノード/秒）
import * as fs from "fs";
import { Position } from "../src/engine/rules";
import { nn2Out, nn2OutFull, loadNet2 } from "../src/engine/nn2";
import { Searcher } from "../src/engine/search";
import { DEFAULT_WEIGHTS } from "../src/engine/eval";
const [bin, wf] = process.argv.slice(2);
const net = loadNet2(JSON.parse(fs.readFileSync(wf, "utf8")));
const b = fs.readFileSync(bin); const ps: Position[] = [];
for (let o = 0; o + 168 <= b.length && ps.length < 200; o += 168 * 3) { const p = Position.initial(); p.loadSnapshot(new Int8Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + 161))); ps.push(p); }
let maxd = 0;
for (let r = 0; r < 3; r++) for (const p of ps) { const a = nn2Out(p, net); const f = nn2OutFull(p, net); maxd = Math.max(maxd, Math.abs(a - f)); nn2Out(ps[(Math.random() * ps.length) | 0], net); }
console.log("差分と素直な計算の最大差", maxd.toExponential(2));
const s = new Searcher(18);
for (const [name, w] of [["手作り", DEFAULT_WEIGHTS], ["NN付き", { ...DEFAULT_WEIGHTS, net2: net }]] as const) {
  let nodes = 0; const t0 = Date.now();
  for (const p of ps.slice(0, 40)) { s.clear(); const r = s.search(p.clone(), { timeMs: 150, weights: w as any }); nodes += r.nodes; }
  console.log(name, "nps", Math.round(nodes / ((Date.now() - t0) / 1000)));
}
