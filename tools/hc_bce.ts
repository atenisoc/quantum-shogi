// 手作り評価（静止探索値）の勝敗予測BCE（nn_train と同じ検証分割：末尾15%）
import { readFileSync } from "node:fs";
import { Position } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
import { DEFAULT_WEIGHTS } from "../src/engine/eval";
const files = process.argv.slice(2);
const snaps: Int8Array[] = [], lab: number[] = [];
for (const f of files) { const b = new Int8Array(readFileSync(f).buffer.slice(0)); for (let i = 0; i < b.length / 162; i++) { snaps.push(b.subarray(i * 162, i * 162 + 161)); lab.push(b[i * 162 + 161] / 2); } }
const N = snaps.length, from = Math.floor(N * 0.85);
const p = Position.initial(), s = new Searcher(10);
const vals: number[] = [];
for (let i = from; i < N; i++) { p.loadSnapshot(snaps[i]); vals.push(Math.max(-8000, Math.min(8000, s.quiesce(p, DEFAULT_WEIGHTS)))); }
let best = 9, bk = 0;
for (let k = 0.02; k < 2; k += 0.01) {
  let L = 0;
  vals.forEach((v, j) => { const pr = 1 / (1 + Math.exp(-k * v / 400)); const y = lab[from + j]; L += -(y * Math.log(pr + 1e-7) + (1 - y) * Math.log(1 - pr + 1e-7)); });
  L /= vals.length; if (L < best) { best = L; bk = k; }
}
console.log(`handcrafted valid BCE=${best.toFixed(4)} (K=${bk.toFixed(2)}, n=${vals.length})`);
