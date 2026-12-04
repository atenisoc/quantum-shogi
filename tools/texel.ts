// Texel法による評価重みの調整
// gen:  node build/texel.js gen <games> <seed>   → results/texel_data.bin
// tune: node build/texel.js tune               → results/texel_weights.json
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Position, mvTo } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
import { DEFAULT_WEIGHTS, Weights } from "../src/engine/eval";
import { makeAgent } from "./agentspec";

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- データ生成 ----
function playOne(seed: number): { snaps: Int8Array[]; result: number } {
  const rng = mulberry(seed);
  const a = makeAgent(process.env.GEN_AGENT ?? "ab:nodes=1500");
  const p = Position.initial();
  const ms: number[] = [];
  const nOpen = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < nOpen; i++) { p.generate(ms); const q = ms.filter((m) => p.board[mvTo(m)] < 0); p.make(q[Math.floor(rng() * q.length)]); }
  const snaps: Int8Array[] = [];
  while (p.winner < 0 && p.ply < 300) {
    if (p.repetitionCount() >= 4) return { snaps, result: 0.5 };
    p.generate(ms);
    if (!ms.length) { p.winner = p.turn ^ 1; break; }
    if (p.ply >= 6 && rng() < 0.2) snaps.push(p.snapshot());
    // 多様性のため 5% だけランダム手
    const mv = rng() < 0.05 ? ms[Math.floor(rng() * ms.length)] : a.choose(p, rng).move;
    p.make(mv);
  }
  const result = p.winner === 0 ? 1 : p.winner === 1 ? 0 : 0.5; // 先手視点
  return { snaps, result };
}

if (!isMainThread) {
  parentPort!.on("message", (seed: number) => parentPort!.postMessage(playOne(seed)));
} else {
  const [cmd, a1, a2] = process.argv.slice(2);
  if (cmd === "gen") {
    const games = Number(a1 ?? 1000), seed0 = Number(a2 ?? 1);
    const out: number[] = [];
    let done = 0, next = 0, npos = 0;
    const t0 = Date.now();
    const finish = () => {
      // 既存データに追記
      const OUT = process.env.GEN_OUT ?? "results/texel_data.bin";
      const prev = existsSync(OUT) ? readFileSync(OUT) : Buffer.alloc(0);
      writeFileSync(OUT, Buffer.concat([prev, Buffer.from(Int8Array.from(out).buffer)]));
      console.log(`games=${games} positions=${npos} sec=${Math.round((Date.now() - t0) / 1000)}`);
    };
    for (let k = 0; k < cpus().length; k++) {
      const w = new Worker(__filename);
      const feed = () => { if (next < games) w.postMessage(seed0 * 1000003 + next++); else w.terminate(); };
      w.on("message", (r: { snaps: Int8Array[]; result: number }) => {
        for (const s of r.snaps) {
          // 1レコード = 161 + 結果(手番側視点 0/1/2: 負/分/勝)
          const turn = s[160];
          const res = r.result === 0.5 ? 1 : (r.result === 1) === (turn === 0) ? 2 : 0;
          for (let i = 0; i < 161; i++) out.push(s[i]);
          out.push(res); npos++;
        }
        done++;
        if (done % 100 === 0) process.stderr.write(`${done}/${games} pos=${npos}\n`);
        if (done === games) finish();
        feed();
      });
      feed();
    }
  } else if (cmd === "tune") {
    const buf = new Int8Array(readFileSync("results/texel_data.bin").buffer.slice(0));
    const N = buf.length / 162;
    const snaps: Int8Array[] = [], res: number[] = [];
    for (let i = 0; i < N; i++) { snaps.push(buf.subarray(i * 162, i * 162 + 161)); res.push(buf[i * 162 + 161] / 2); }
    // 学習 / 検証（局面ハッシュ的に分割：インデックスの末尾）
    const train: number[] = [], valid: number[] = [];
    for (let i = 0; i < N; i++) (i % 5 === 0 ? valid : train).push(i);
    const p = Position.initial();
    const s = new Searcher(10);
    const qval = (w: Weights, idx: number[]) => idx.map((i) => { p.loadSnapshot(snaps[i]); return s.quiesce(p, w); });
    const lossOf = (vals: number[], idx: number[], K: number) => {
      let L = 0;
      for (let j = 0; j < idx.length; j++) { const v = Math.max(-5000, Math.min(5000, vals[j])); const pr = 1 / (1 + Math.exp(-K * v / 400)); const d = res[idx[j]] - pr; L += d * d; }
      return L / idx.length;
    };
    // K の決定
    let w: Weights = JSON.parse(JSON.stringify(DEFAULT_WEIGHTS));
    const v0 = qval(w, train);
    let K = 1, bestL = Infinity;
    for (let k = 0.05; k <= 3; k += 0.01) { const L = lossOf(v0, train, k); if (L < bestL) { bestL = L; K = k; } }
    // 継続学習：初期重みファイル
    if (a1) { w = JSON.parse(readFileSync(a1, "utf8")); bestL = lossOf(qval(w, train), train, K); }
    const vv0 = qval(w, valid);
    console.log(`N=${N} train=${train.length} valid=${valid.length} K=${K.toFixed(2)} trainLoss=${bestL.toFixed(5)} validLoss=${lossOf(vv0, valid, K).toFixed(5)}`);
    // パラメータ定義（取得・設定・刻み）
    type Param = { name: string; get: (w: Weights) => number; set: (w: Weights, v: number) => void; step: number; min: number };
    const P: Param[] = [];
    const KN = ["王", "飛", "角", "金", "銀", "桂", "香", "歩"];
    for (let k = 1; k < 8; k++) P.push({ name: `vU${KN[k]}`, get: (w) => w.vU[k], set: (w, v) => (w.vU[k] = v), step: 40, min: 20 });
    P.push({ name: "vP竜", get: (w) => w.vP[1], set: (w, v) => (w.vP[1] = v), step: 50, min: 100 });
    P.push({ name: "vP馬", get: (w) => w.vP[2], set: (w, v) => (w.vP[2] = v), step: 50, min: 100 });
    P.push({ name: "vP小駒成", get: (w) => w.vP[4], set: (w, v) => { for (const k of [4, 5, 6, 7]) w.vP[k] = v; }, step: 40, min: 100 });
    for (const [n, st, mn] of [["handMul", 0.05, 0.5], ["handUncBonus", 4, 0], ["unc", 3, 0], ["mob", 1, 0.5], ["kLoc", 150, 0], ["kDanger", 150, 0], ["kDanger2", 150, 0], ["kDefMul", 0.1, 0], ["kEscape", 10, 0], ["tempo", 10, 0]] as [keyof Weights, number, number][])
      P.push({ name: n, get: (w) => w[n] as number, set: (w, v) => ((w as any)[n] = v), step: st, min: mn });
    let cur = bestL;
    const ROUNDS = Number(a2 ?? 6);
    for (let round = 0; round < ROUNDS; round++) {
      let improved = false;
      for (const pa of P) {
        for (const dir of [1, -1]) {
          const w2: Weights = JSON.parse(JSON.stringify(w));
          const nv = Math.max(pa.min, pa.get(w) + dir * pa.step);
          if (nv === pa.get(w)) continue;
          pa.set(w2, nv);
          const L = lossOf(qval(w2, train), train, K);
          if (L < cur - 1e-6) { cur = L; w = w2; improved = true; process.stderr.write(`round${round} ${pa.name}=${nv} loss=${L.toFixed(5)}\n`); break; }
        }
      }
      // 刻みを半分に
      if (!improved) { for (const pa of P) pa.step /= 2; if (P[0].step < 5) break; }
    }
    const vv = qval(w, valid);
    console.log(`final trainLoss=${cur.toFixed(5)} validLoss=${lossOf(vv, valid, K).toFixed(5)}`);
    writeFileSync(a1 ? "results/texel_weights2.json" : "results/texel_weights.json", JSON.stringify(w, null, 1));
    console.log(JSON.stringify(w));
  }
}
