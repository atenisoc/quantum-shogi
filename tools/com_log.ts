// 自COM同士の対局を、sg_analyze.js が読める形式（sg_enc.jsonl と同じ）で記録する
// 使い方: node build/com_log.js 出力.jsonl 局数 シード [AGENT=ab:time=150]
import * as fs from "fs";
import { Position, setAutoPromo, setUchifu } from "../src/engine/rules";
import { makeAgent } from "./agentspec";
import { mulberry } from "./game";

setUchifu(true); setAutoPromo(true);
const [out, nStr, seedStr] = process.argv.slice(2);
const spec = process.env.AGENT ?? "ab:time=150";
const a = makeAgent(spec), b = makeAgent(spec);
const n = Number(nStr ?? 10), seed = Number(seedStr ?? 1);
for (let g = 0; g < n; g++) {
  const p = Position.initial();
  const rng = mulberry(seed * 1000 + g);
  const moves: number[] = [];
  const ms: number[] = [];
  // 序盤2手は静かな手からランダム（同じ将棋ばかりにならないように）
  for (let i = 0; i < 2; i++) { p.generate(ms); const m = ms[Math.floor(rng() * ms.length)]; p.make(m); moves.push(m); }
  let msg = "王に確定した駒を取りました";
  while (p.winner < 0) {
    if (p.ply >= 300 || p.repetitionCount() >= 4) { msg = "引き分け"; break; }
    p.generate(ms);
    if (!ms.length) { p.winner = p.turn ^ 1; break; }
    const m = (p.turn === 0 ? a : b).choose(p, rng).move;
    p.make(m); moves.push(m);
  }
  const w = p.winner;
  const ranking = w === 0 ? [0, 1] : w === 1 ? [1, 0] : null;
  fs.appendFileSync(out, JSON.stringify({ id: `com${seed}-${g}`, players: [["com", "COM", 0], ["com", "COM", 0]], status: { message: msg, ranking }, moves }) + "\n");
}
