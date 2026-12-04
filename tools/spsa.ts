// SPSA：対局結果から評価重みを直接調整する
// node build/spsa.js <iterations> <nodes> [seed] [init.json]  → results/spsa_weights.json, results/spsa_log.jsonl
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { cpus } from "node:os";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { DEFAULT_WEIGHTS, Weights } from "../src/engine/eval";
import { searchAgent } from "../src/engine/agents";
import { playGame } from "./game";

interface P { name: string; get: (w: Weights) => number; set: (w: Weights, v: number) => void; c: number; min: number; max: number; }
const KN = ["王", "飛", "角", "金", "銀", "桂", "香", "歩"];
function params(): P[] {
  const P: P[] = [];
  for (let k = 1; k < 8; k++) P.push({ name: `vU${KN[k]}`, get: (w) => w.vU[k], set: (w, v) => (w.vU[k] = v), c: k === 7 ? 15 : 50, min: 20, max: 2000 });
  P.push({ name: "vP竜", get: (w) => w.vP[1], set: (w, v) => (w.vP[1] = v), c: 60, min: 200, max: 2500 });
  P.push({ name: "vP馬", get: (w) => w.vP[2], set: (w, v) => (w.vP[2] = v), c: 60, min: 200, max: 2500 });
  P.push({ name: "vP小駒成", get: (w) => w.vP[4], set: (w, v) => { for (const k of [4, 5, 6, 7]) w.vP[k] = v; }, c: 40, min: 100, max: 1200 });
  const add = (n: keyof Weights, c: number, min: number, max: number) => P.push({ name: n, get: (w) => w[n] as number, set: (w, v) => ((w as any)[n] = v), c, min, max });
  add("handMul", 0.06, 0.4, 1.5); add("handUncBonus", 4, 0, 60); add("unc", 3, 0, 60); add("mob", 1, 0.5, 15);
  add("kLoc", 150, 0, 4000); add("kDanger", 150, 0, 4000); add("kDanger2", 150, 0, 4000); add("kDefMul", 0.1, 0, 1);
  add("kEscape", 10, 0, 150); add("tempo", 8, 0, 100);
  return P;
}

if (!isMainThread) {
  // ワーカー：θ+ と θ− で先後入れ替えの2局を指し、θ+ の得点−θ− の得点（-1..1）を返す
  parentPort!.on("message", (t: { wp: Weights; wm: Weights; nodes: number; seed: number }) => {
    const a = searchAgent("plus", { nodeLimit: t.nodes, timeMs: 1e9, weights: t.wp }, 16);
    const b = searchAgent("minus", { nodeLimit: t.nodes, timeMs: 1e9, weights: t.wm }, 16);
    const g1 = playGame(a, b, t.seed, 2, t.seed * 3 + 1, 300);
    const g2 = playGame(b, a, t.seed, 2, t.seed * 3 + 2, 300);
    const r = (g1.result - g2.result) / 2; // a(θ+)視点：g1はaが先手、g2はaが後手
    parentPort!.postMessage(r);
  });
} else {
  const [itS = "1000", nodesS = "800", seedS = "1", init] = process.argv.slice(2);
  const iters = Number(itS), nodes = Number(nodesS), seed0 = Number(seedS);
  const PS = params();
  let theta: Weights = init ? JSON.parse(readFileSync(init, "utf8")) : JSON.parse(JSON.stringify(DEFAULT_WEIGHTS));
  const LR = 0.12; // 1対あたりの移動量（c に対する比）
  let rnd = seed0 >>> 0;
  const rand = () => { rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0; return rnd / 4294967296; };
  const hist: number[][] = [];
  writeFileSync("results/spsa_log.jsonl", "");
  let sent = 0, done = 0, sumR = 0;
  const t0 = Date.now();
  const pending = new Map<number, number[]>(); // job -> delta
  const finish = () => {
    // 後半30%の平均を最終値に
    const from = Math.floor(hist.length * 0.7);
    const avg = PS.map((_, i) => hist.slice(from).reduce((s, h) => s + h[i], 0) / (hist.length - from));
    const w: Weights = JSON.parse(JSON.stringify(theta));
    PS.forEach((p, i) => p.set(w, Math.round(avg[i] * 1000) / 1000));
    writeFileSync("results/spsa_weights.json", JSON.stringify(w, null, 1));
    console.log(JSON.stringify({ iters, nodes, sec: Math.round((Date.now() - t0) / 1000), final: Object.fromEntries(PS.map((p, i) => [p.name, +avg[i].toFixed(3)])) }));
    process.exit(0);
  };
  for (let k = 0; k < cpus().length; k++) {
    const wk = new Worker(__filename);
    let myJob = -1;
    const feed = () => {
      if (sent >= iters) { wk.terminate(); return; }
      const delta = PS.map(() => (rand() < 0.5 ? -1 : 1));
      const wp: Weights = JSON.parse(JSON.stringify(theta)), wm: Weights = JSON.parse(JSON.stringify(theta));
      PS.forEach((p, i) => {
        const v = p.get(theta);
        p.set(wp, Math.min(p.max, Math.max(p.min, v + p.c * delta[i])));
        p.set(wm, Math.min(p.max, Math.max(p.min, v - p.c * delta[i])));
      });
      myJob = sent++;
      pending.set(myJob, delta);
      wk.postMessage({ wp, wm, nodes, seed: seed0 * 100003 + myJob });
    };
    wk.on("message", (r: number) => {
      const delta = pending.get(myJob)!; pending.delete(myJob);
      PS.forEach((p, i) => p.set(theta, Math.min(p.max, Math.max(p.min, p.get(theta) + LR * p.c * r * delta[i]))));
      hist.push(PS.map((p) => p.get(theta)));
      done++; sumR += Math.abs(r);
      if (done % 50 === 0) {
        appendFileSync("results/spsa_log.jsonl", JSON.stringify({ done, sec: Math.round((Date.now() - t0) / 1000), theta: Object.fromEntries(PS.map((p) => [p.name, +p.get(theta).toFixed(2)])) }) + "\n");
        process.stderr.write(`${done}/${iters} decisive=${(sumR / done).toFixed(2)}\n`);
      }
      if (done === iters) finish();
      else feed();
    });
    feed();
  }
}
