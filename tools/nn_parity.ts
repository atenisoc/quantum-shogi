import { readFileSync } from "node:fs";
import { Position } from "../src/engine/rules";
import { loadNet, nnLogit } from "../src/engine/nn";
import { Searcher } from "../src/engine/search";
import { DEFAULT_WEIGHTS } from "../src/engine/eval";
const net = loadNet(JSON.parse(readFileSync("results/nn_net.json", "utf8")));
const b = new Int8Array(readFileSync("results/texel_data.bin").buffer.slice(0));
const p = Position.initial(), s = new Searcher(10);
const out: number[] = [];
for (let i = 0; i < 3; i++) { p.loadSnapshot(b.subarray(i * 162, i * 162 + 161)); const q = Math.max(-8000, Math.min(8000, s.quiesce(p, DEFAULT_WEIGHTS))); p.loadSnapshot(b.subarray(i * 162, i * 162 + 161)); out.push(+(nnLogit(p, net) + 0.17 * q / 400).toFixed(5)); }
const t0 = Date.now(); let n = 0; while (Date.now() - t0 < 500) { nnLogit(p, net); n++; }
console.log("TS (sample0, sample2(=pos1), sample4(=pos2)):", out, " nnLogit/s:", n * 2);
