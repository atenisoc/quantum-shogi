// 学習データ（局面スナップショット＋結果）→ 評価ネット用の疎特徴ファイル
// node build/nn_dump.js out.bin in1.bin [in2.bin ...]
import { readFileSync, writeFileSync } from "node:fs";
import { Position } from "../src/engine/rules";
import { nnFeatures, NN_MAXACT, NN_INPUT } from "../src/engine/nn";
import { Searcher } from "../src/engine/search";
import { DEFAULT_WEIGHTS } from "../src/engine/eval";
const KHC = Number(process.env.KHC ?? "0.22");
const srch = new Searcher(10);
const base: number[] = [];
const [out, ...ins] = process.argv.slice(2);
const p = Position.initial();
const idx = new Int32Array(NN_MAXACT), val = new Float32Array(NN_MAXACT);
const counts: number[] = [], labels: number[] = [], allIdx: number[] = [], allVal: number[] = [], group: number[] = [];
let g = 0;
for (const f of ins) {
  const buf = new Int8Array(readFileSync(f).buffer.slice(0));
  const N = buf.length / 162;
  for (let i = 0; i < N; i++) {
    p.loadSnapshot(buf.subarray(i * 162, i * 162 + 161));
    const lab = buf[i * 162 + 161] / 2;
    const q = Math.max(-8000, Math.min(8000, srch.quiesce(p, DEFAULT_WEIGHTS)));
    p.loadSnapshot(buf.subarray(i * 162, i * 162 + 161));
    for (const mir of [false, true]) {
      const n = nnFeatures(p, idx, val, mir);
      counts.push(n); labels.push(lab); group.push(g); base.push(KHC * q / 400);
      for (let j = 0; j < n; j++) { allIdx.push(idx[j]); allVal.push(val[j]); }
    }
    g++;
  }
}
const hdr = new Int32Array([counts.length, allIdx.length, NN_INPUT]);
writeFileSync(out, Buffer.concat([Buffer.from(hdr.buffer), Buffer.from(Int32Array.from(counts).buffer), Buffer.from(Float32Array.from(labels).buffer), Buffer.from(Int32Array.from(group).buffer), Buffer.from(Float32Array.from(base).buffer), Buffer.from(Int32Array.from(allIdx).buffer), Buffer.from(Float32Array.from(allVal).buffer)]));
console.log(`samples=${counts.length} entries=${allIdx.length} avgActive=${(allIdx.length / counts.length).toFixed(1)} input=${NN_INPUT}`);
