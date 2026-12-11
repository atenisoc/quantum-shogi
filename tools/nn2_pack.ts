// 評価ネット v2 を int16 に量子化して TS モジュール（base64）にする
// 使い方: node build/nn2_pack.js w2.json src/engine/nn2_weights.ts
import * as fs from "fs";
const [inp, out] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(inp, "utf8"));
const keys = ["emb", "hw", "hb", "w2", "b2", "w3", "b3", "w4"];
const parts: { key: string; scale: number; n: number }[] = [];
const bytes: number[] = [];
for (const k of keys) {
  const a: number[] = j[k];
  let mx = 0; for (const v of a) mx = Math.max(mx, Math.abs(v)); mx = mx || 1;
  const scale = mx / 32767;
  parts.push({ key: k, scale, n: a.length });
  for (const v of a) { const q = Math.max(-32767, Math.min(32767, Math.round(v / scale))) & 65535; bytes.push(q & 255, q >> 8); }
}
const b64 = Buffer.from(bytes).toString("base64");
fs.writeFileSync(out, `// 自動生成（tools/nn2_pack.ts）: 評価ネット v2 の int16 量子化重み\nexport const NN2_META = ${JSON.stringify({ H: j.H, L2: j.L2, K: j.K, b4: j.b4, parts })};\nexport const NN2_B64 = "${b64}";\n`);
console.log(`params ${bytes.length}  base64 ${(b64.length / 1024).toFixed(0)}KB`);
