import * as fs from "fs";
import { Position } from "../src/engine/rules";
import { loadNet2, loadNet2Packed, nn2OutFull } from "../src/engine/nn2";
import { NN2_META, NN2_B64 } from "../src/engine/nn2_weights";
const a = loadNet2(JSON.parse(fs.readFileSync("results/nn2/pod/w2.json", "utf8")));
const b = loadNet2Packed(NN2_META as any, NN2_B64);
const buf = fs.readFileSync("results/nn2/d1_a.bin");
let mx = 0, sum = 0, n = 0;
for (let o = 0; o + 168 <= buf.length && n < 2000; o += 168 * 5) { const p = Position.initial(); p.loadSnapshot(new Int8Array(buf.buffer.slice(buf.byteOffset + o, buf.byteOffset + o + 161))); const d = Math.abs(nn2OutFull(p, a) - nn2OutFull(p, b)) * a.K; mx = Math.max(mx, d); sum += d; n++; }
console.log("int16 vs float 評価差(点) 最大", mx.toFixed(1), "平均", (sum / n).toFixed(2), "局面", n);
