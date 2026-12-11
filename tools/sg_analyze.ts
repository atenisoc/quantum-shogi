// 将棋ったー棋譜（sg_replay.js --out で作る sg_enc.jsonl）の分析
//  1) 勝敗・終局理由・先後勝率
//  2) 王の位置がいつ確定したか（王の候補が1枚に絞られた手数）を勝者・敗者で比較
//  3) 自エンジン(0.15s)の指し手と、勝った側の人間の指し手の一致率
import * as fs from "fs";
import { Position, setAutoPromo, setUchifu, K, bit, mvPiece, mvTo, mvPromo, mvDrop } from "../src/engine/rules";
import { makeAgent } from "./agentspec";

setAutoPromo(false); setUchifu(false);
const file = process.argv[2] ?? "data/sg_enc.jsonl";
const sampleN = Number(process.argv[3] ?? 300);
if (sampleN === 0) process.env.SKIP = '1';
const games = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));

const isAI = (pl: any[]) => String(pl[0]).startsWith("bot:");
/** side の王の候補を持つ駒の数 */
function kingCands(p: Position, side: number) {
  let n = 0;
  for (let i = 0; i < p.mask.length; i++) if (p.side0[i] === side && p.sq[i] >= 0 && (p.mask[i] & bit(K))) n++;
  return n;
}

let sw = 0, gw = 0, dr = 0;
const CHK = [20, 40, 60, 80];
const atW: number[][] = CHK.map(() => []), atL: number[][] = CHK.map(() => []);
const confW: number[] = [], confL: number[] = [], lenArr: number[] = [];
const candAtEndW: number[] = [], candAtEndL: number[] = [];
let neverConfW = 0, neverConfL = 0, decisive = 0;
const samples: { pos: Position; human: number }[] = [];
let rngState = 12345; const rnd = () => (rngState = (rngState * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

for (const g of games) {
  const winSide = g.status.ranking ? g.status.ranking.indexOf(0) : -1; // ranking[side]=0 が勝者
  const draw = /引き分け/.test(g.status.message ?? "");
  if (draw || winSide < 0) { dr++; continue; }
  decisive++;
  winSide === 0 ? sw++ : gw++;
  const p = Position.initial();
  const conf = [-1, -1];
  for (const t of CHK) if (t <= g.moves.length) {} 
  for (let i = 0; i < g.moves.length; i++) {
    // 勝者の人間の手をサンプル（序盤10手以降）
    const humanWinner = p.turn === winSide && !isAI(g.players[winSide]);
    if (humanWinner && i >= 10 && rnd() < 0.08) samples.push({ pos: p.clone(), human: g.moves[i] });
    p.make(g.moves[i]);
    for (let s = 0; s < 2; s++) if (conf[s] < 0 && kingCands(p, s) <= 1) conf[s] = i + 1;
    const ci = CHK.indexOf(i + 1);
    if (ci >= 0 && g.moves.length > i + 6) { atW[ci].push(kingCands(p, winSide)); atL[ci].push(kingCands(p, winSide ^ 1)); }
  }
  const n = g.moves.length; lenArr.push(n);
  const W = winSide, L = winSide ^ 1;
  if (conf[W] < 0) neverConfW++; else confW.push(conf[W] / n);
  if (conf[L] < 0) neverConfL++; else confL.push(conf[L] / n);
  candAtEndW.push(kingCands(p, W)); candAtEndL.push(kingCands(p, L));
}
const avg = (a: number[]) => (a.reduce((x, y) => x + y, 0) / Math.max(1, a.length));
const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1] ?? NaN; };
console.log(`対局 ${games.length}（勝敗あり ${decisive} / 引き分け等 ${dr}）`);
console.log(`先手勝ち ${sw} / 後手勝ち ${gw}（先手勝率 ${(100 * sw / decisive).toFixed(1)}%）  手数 中央値 ${med(lenArr)}`);
console.log(`王が1枚に確定した時点（対局の何%地点か）: 勝者 平均${(100 * avg(confW)).toFixed(0)}%・最後まで未確定 ${neverConfW}局 / 敗者 平均${(100 * avg(confL)).toFixed(0)}%・最後まで未確定 ${neverConfL}局`);
console.log(`終局時の王の候補の数（平均）: 勝者 ${avg(candAtEndW).toFixed(2)} / 敗者 ${avg(candAtEndL).toFixed(2)}`);

console.log(`王の候補の数（その手数で対局が続いている局のみ）: ` + CHK.map((t, k) => `${t}手 勝者${avg(atW[k]).toFixed(1)}/敗者${avg(atL[k]).toFixed(1)}(${atW[k].length}局)`).join("  "));
// 一致率
if (sampleN === 0) process.exit(0);
const spec = process.env.AGENT ?? "ab:time=150";
const ag = makeAgent(spec);
const same = (a: number, b: number, p: Position) =>
  mvTo(a) === mvTo(b) && mvPromo(a) === mvPromo(b) && mvDrop(a) === mvDrop(b) &&
  (mvDrop(a) ? true : p.sq[mvPiece(a)] === p.sq[mvPiece(b)]);
let hit = 0, tot = 0;
for (const s of samples.slice(0, sampleN)) {
  const r = ag.choose(s.pos.clone(), Math.random);
  if (same(r.move, s.human, s.pos)) hit++;
  tot++;
}
console.log(`勝った人間の指し手と自エンジン(${spec})の一致率: ${hit}/${tot} = ${(100 * hit / Math.max(1, tot)).toFixed(1)}%`);
