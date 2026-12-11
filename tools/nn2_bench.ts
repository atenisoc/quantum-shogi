// 評価の速さ：手作りのみ vs NN v2付き（自己対局の局面で計測）
import * as fs from "fs";
import { Position } from "../src/engine/rules";
import { evaluate, DEFAULT_WEIGHTS } from "../src/engine/eval";
import { loadNet2 } from "../src/engine/nn2";
const [bin, wf] = process.argv.slice(2);
const b = fs.readFileSync(bin); const ps: Position[] = [];
for (let o = 0; o + 168 <= b.length && ps.length < 300; o += 168 * 3) { const p = Position.initial(); p.loadSnapshot(new Int8Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + 161))); ps.push(p); }
const w2 = { ...DEFAULT_WEIGHTS, net2: loadNet2(JSON.parse(fs.readFileSync(wf, "utf8"))) };
for (const [name, w] of [["手作り", DEFAULT_WEIGHTS], ["NN付き", w2], ["手作り", DEFAULT_WEIGHTS], ["NN付き", w2]] as const) {
  let n = 0; const t0 = Date.now();
  while (Date.now() - t0 < 1500) { for (const p of ps) evaluate(p, w as any); n += ps.length; }
  console.log(name, ((Date.now() - t0) * 1000 / n).toFixed(2), "μs/局面");
}
