// NN評価（07方式）の学習データ生成：現行エンジン同士の自己対局で、各局面の
// 「探索評価（手番側）」「静的評価」「静止探索値」を記録する。
// 使い方: node build/nn2_gen.js 出力.bin 局数 シード [ノード数=8000]
// 出力: 1局面 = スナップショット161バイト + int16×3（探索, 静的, 静止）+ 勝敗int8（手番側 1/0/-1） = 168バイト
import * as fs from "fs";
import { Position, mvTo, setUchifu, setAutoPromo } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
import { evaluate, DEFAULT_WEIGHTS } from "../src/engine/eval";
import { mulberry } from "./game";
import { loadNet2 } from "../src/engine/nn2";

setUchifu(true); setAutoPromo(true);
const [out, nStr, seedStr, nodesStr] = process.argv.slice(2);
const N = Number(nStr ?? 10), seed = Number(seedStr ?? 1), NODES = Number(nodesStr ?? 8000);
const s = new Searcher(18);
const W: any = process.env.NNW ? { ...DEFAULT_WEIGHTS, net2: loadNet2(JSON.parse(fs.readFileSync(process.env.NNW, "utf8"))) } : DEFAULT_WEIGHTS;
const q = new Searcher(10);
const REC = 168;
const clamp = (x: number) => Math.max(-30000, Math.min(30000, Math.round(x)));
let total = 0;
const fd = fs.openSync(out, "a");
for (let g = 0; g < N; g++) {
  const rng = mulberry(seed * 100003 + g);
  const p = Position.initial();
  const ms: number[] = [];
  const recs: { snap: Int8Array; sc: number; st: number; qs: number; turn: number }[] = [];
  const nRand = 2 + Math.floor(rng() * 5); // 序盤2〜6手は静かな手からランダム
  for (let i = 0; i < nRand; i++) {
    p.generate(ms);
    const quiet = ms.filter(m => p.board[mvTo(m)] < 0);
    p.make(quiet[Math.floor(rng() * quiet.length)]);
  }
  let result = -1; // 勝者（-1: 引き分け）
  while (p.winner < 0) {
    if (p.ply >= 300 || p.repetitionCount() >= 4) break;
    p.generate(ms);
    if (!ms.length) { p.winner = p.turn ^ 1; break; }
    const r = s.search(p, { nodeLimit: NODES, timeMs: 1e9, weights: W });
    const snap = p.snapshot();
    const st = evaluate(p, DEFAULT_WEIGHTS); // 静的評価・静止探索は常に手作り評価（補正の基準）
    const qp = p.clone();
    const qs = q.quiesce(qp, DEFAULT_WEIGHTS);
    recs.push({ snap, sc: r.score, st, qs, turn: p.turn });
    // 序盤12手までは時々2番目以降の手も（局面の多様化）
    let mv = r.best;
    if (p.ply < 12 && rng() < 0.25 && r.rootScores && r.rootScores.length > 1) {
      const alt = r.rootScores.filter((x: any) => x.score > r.score - 80);
      if (alt.length) mv = alt[Math.floor(rng() * alt.length)].move;
    }
    p.make(mv);
  }
  result = p.winner;
  const buf = Buffer.alloc(recs.length * REC);
  recs.forEach((r, i) => {
    const o = i * REC;
    Buffer.from(r.snap.buffer).copy(buf, o);
    buf.writeInt16LE(clamp(r.sc), o + 161); buf.writeInt16LE(clamp(r.st), o + 163); buf.writeInt16LE(clamp(r.qs), o + 165);
    buf.writeInt8(result === 0 || result === 1 ? (result === r.turn ? 1 : -1) : 0, o + 167);
  });
  fs.writeSync(fd, buf);
  total += recs.length;
  if (g % 10 === 9) console.error(`game ${g + 1} positions ${total}`);
}
fs.closeSync(fd);
console.error(`done ${N} games ${total} positions`);
