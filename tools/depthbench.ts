import { Position } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
import { makeAgent } from "./agentspec";
// 自己対戦から 序盤(10手) 中盤(30手) 終盤寄り(50手) の局面を作り、時間ごとの到達深さを測る
const a = makeAgent("ab:nodes=1500");
let seed = 5; const rng = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const positions: { ply: number; p: Position }[] = [];
for (let g = 0; g < 4; g++) {
  const p = Position.initial();
  const ms: number[] = [];
  for (let i = 0; i < 2; i++) { p.generate(ms); p.make(ms[Math.floor(rng() * ms.length)]); }
  while (p.winner < 0 && p.ply < 52) {
    if ([10, 30, 50].includes(p.ply)) positions.push({ ply: p.ply, p: p.clone() });
    p.make(a.choose(p, rng).move);
  }
}
const s = new Searcher(19);
for (const t of [100, 300, 1000, 3000]) {
  const by: Record<number, number[]> = {}; let nps = 0;
  for (const { ply, p } of positions) {
    s.clear();
    const r = s.search(p, { timeMs: t });
    (by[ply] ??= []).push(r.completedDepth);
    nps += r.nodes / Math.max(1, r.timeMs) * 1000;
  }
  console.log(`${t}ms: ` + Object.entries(by).map(([k, v]) => `${k}手目 深さ${v.join("/")}`).join("  ") + `  平均${Math.round(nps / positions.length / 1000)}kノード/秒`);
}
