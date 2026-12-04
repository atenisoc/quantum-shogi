// 自己対戦・棋力計測ツール
// 使い方: node build/selfplay.js <agentA> <agentB> [pairs=50] [plies=2] [seed=1]
// エージェント指定例: random | capture | ab:nodes=3000 | ab:time=100 | ab:nodes=3000,w=material | ab:nodes=3000,mob=3
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { Position, mvTo } from "../src/engine/rules";
import { Agent } from "../src/engine/agents";
import { makeAgent } from "./agentspec";
import { playGame, GameResult } from "./game";

function wilson(score: number, n: number, z = 1.96) {
  if (n === 0) return [0, 1];
  const p = score / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - r) / d, (c + r) / d];
}
const elo = (s: number) => (s <= 0 ? -Infinity : s >= 1 ? Infinity : -400 * Math.log10(1 / s - 1));

interface Task { pair: number; swap: boolean; }

if (isMainThread) {
  const [A, B, pairsS = "50", pliesS = "2", seedS = "1"] = process.argv.slice(2);
  const pairs = Number(pairsS), opening = Number(pliesS), seed = Number(seedS);
  const tasks: Task[] = [];
  for (let i = 0; i < pairs; i++) { tasks.push({ pair: i, swap: false }); tasks.push({ pair: i, swap: true }); }
  const nW = Math.min(Number(process.env.SP_WORKERS ?? cpus().length), tasks.length);
  let w = 0, d = 0, l = 0, plies = 0, done = 0;
  const reasons: Record<string, number> = {};
  const t0 = Date.now();
  let next = 0;
  const finish = () => {
    const n = w + d + l, score = w + d / 2;
    const [lo, hi] = wilson(score, n);
    const fmt = (x: number) => (isFinite(x) ? Math.round(x).toString() : x > 0 ? "+∞" : "-∞");
    console.log(JSON.stringify({ A, B, games: n, win: w, draw: d, loss: l, score: +(score / n).toFixed(3), ci95: [+lo.toFixed(3), +hi.toFixed(3)], elo: fmt(elo(score / n)), eloCI: [fmt(elo(lo)), fmt(elo(hi))], avgPlies: Math.round(plies / n), reasons, sec: Math.round((Date.now() - t0) / 1000) }));
  };
  for (let k = 0; k < nW; k++) {
    const wk = new Worker(__filename, { workerData: { A, B, opening, seed } });
    const feed = () => { if (next < tasks.length) wk.postMessage(tasks[next++]); else wk.terminate(); };
    wk.on("message", (r: GameResult & { swap: boolean }) => {
      const aRes = r.swap ? -r.result : r.result; // A視点
      if (aRes > 0) w++; else if (aRes < 0) l++; else d++;
      plies += r.plies; reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
      done++;
      if (process.env.VERBOSE) console.error(`${done}/${tasks.length} W${w} D${d} L${l}`);
      if (done === tasks.length) finish();
      feed();
    });
    feed();
  }
} else {
  const { A, B, opening, seed } = workerData;
  const a = makeAgent(A), b = makeAgent(B);
  parentPort!.on("message", (t: Task) => {
    // 同一ペアは同じ開始局面、先後入替。対局ごとに異なる乱数シード
    const oSeed = seed * 100003 + t.pair;
    const gSeed = seed * 7919 + t.pair * 2 + (t.swap ? 1 : 0);
    const r = t.swap ? playGame(b, a, oSeed, opening, gSeed) : playGame(a, b, oSeed, opening, gSeed);
    parentPort!.postMessage({ ...r, swap: t.swap });
  });
}
