import { Position, bit, P, NPIECE, mvDrop } from "../src/engine/rules";
import { makeAgent } from "./agentspec";
const a = makeAgent("ab:nodes=1200");
let seed = 77; const rng = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
function nifuCount(p: Position) { let c = 0; for (let s = 0; s < 2; s++) { const f = new Array(9).fill(0); for (let i = 0; i < NPIECE; i++) if (p.owner[i] === s && p.sq[i] >= 0 && !p.promo[i] && p.mask[i] === bit(P)) f[p.sq[i] % 9]++; for (const x of f) if (x >= 2) c += x - 1; } return c; }
let games = 0, withNifu = 0, firstPly: number[] = [], plies: number[] = [];
for (let g = 0; g < 60; g++) {
  const p = Position.initial(); const ms: number[] = [];
  for (let i = 0; i < 2; i++) { p.generate(ms); p.make(ms[Math.floor(rng() * ms.length)]); }
  let first = -1;
  while (p.winner < 0 && p.ply < 300) {
    p.generate(ms); if (!ms.length) break;
    const before = nifuCount(p);
    const mv = a.choose(p, rng).move; p.make(mv);
    if (first < 0 && nifuCount(p) > before && !mvDrop(mv)) first = p.ply;
  }
  games++; plies.push(p.ply); if (first >= 0) { withNifu++; firstPly.push(first); }
}
const avg = (x: number[]) => Math.round(x.reduce((a, b) => a + b, 0) / Math.max(1, x.length));
console.log({ games, withNifu, rate: (withNifu / games).toFixed(2), avgFirstPly: avg(firstPly), avgGamePlies: avg(plies) });
