// 量子5五将棋（mini5）向けの座標探索。同一時間(0.15秒/手)で現行best対候補、2段階判定。
// 実行: VARIANT=mini5 node tools/tune5.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
const DIR = "results/tune5";
const LOG = DIR + "/log.jsonl";
const TIME = process.env.TT ?? "150";
let best = JSON.parse(readFileSync(DIR + "/best.json", "utf8"));
const done = new Set(existsSync(DIR + "/done.txt") ? readFileSync(DIR + "/done.txt", "utf8").split("\n").filter(Boolean) : []);
const env = { ...process.env, VARIANT: "mini5" };
function match(candFile, pairs, seed) {
  const out = execFileSync("node", ["build/selfplay.js", `ab:time=${TIME},wf=${candFile}`, `ab:time=${TIME},wf=${DIR}/best.json`, String(pairs), "2", String(seed)], { encoding: "utf8", maxBuffer: 1 << 26, env });
  return JSON.parse(out.trim().split("\n").pop());
}
const set = (w, path, v) => { const c = structuredClone(w); if (Array.isArray(path)) c[path[0]][path[1]] = v; else c[path] = v; return c; };
const get = (w, path) => Array.isArray(path) ? w[path[0]][path[1]] : w[path];
const cands = [];
const mul = (path, f, label) => cands.push({ path, f, label });
mul("kLoc", 0.4, "kLoc×0.4"); mul("kLoc", 2, "kLoc×2");
mul("kDanger", 1.4, "kDanger×1.4"); mul("kDanger", 0.7, "kDanger×0.7");
mul("kDanger2", 1.6, "kDanger2×1.6"); mul("kDanger2", 0.5, "kDanger2×0.5");
mul("kEscape", 2, "kEscape×2"); mul("kEscape", 0.4, "kEscape×0.4");
mul("handMul", 1.12, "handMul×1.12"); mul("handMul", 0.88, "handMul×0.88");
mul("handUncBonus", 3, "handUncBonus×3"); mul("handUncBonus", 0.3, "handUncBonus×0.3");
mul("unc", 2, "unc×2"); mul("unc", 0.5, "unc×0.5");
mul("mob", 2, "mob×2"); mul("mob", 0.5, "mob×0.5");
mul("tempo", 2, "tempo×2"); mul("kDefMul", 1.5, "kDefMul×1.5");
mul(["vU",3], 1.2, "金×1.2"); mul(["vU",3], 0.82, "金×0.82");
mul(["vU",4], 1.2, "銀×1.2"); mul(["vU",4], 0.82, "銀×0.82");
mul(["vU",7], 1.3, "歩×1.3"); mul(["vU",7], 0.75, "歩×0.75");
mul(["vU",1], 1.15, "飛×1.15"); mul(["vU",2], 1.15, "角×1.15");
let seed = 5000 + done.size * 7;
for (const c of cands) {
  const key = "0:" + c.label;
  if (done.has(key)) continue;
  const v = Math.round(get(best, c.path) * c.f * 1000) / 1000;
  const cand = set(best, c.path, v);
  const cf = DIR + "/cand.json"; writeFileSync(cf, JSON.stringify(cand));
  const t0 = Date.now();
  const r1 = match(cf, 60, seed++);
  let acc = false, r2 = null, tot = r1.score;
  if (r1.score >= 0.55) { r2 = match(cf, 60, seed++); tot = (r1.score + r2.score) / 2; acc = tot >= 0.54; }
  appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), label: c.label, value: v, s1: r1.score, s2: r2?.score ?? null, tot, accepted: acc, sec: Math.round((Date.now() - t0) / 1000) }) + "\n");
  if (acc) { best = cand; writeFileSync(DIR + "/best.json", JSON.stringify(best)); }
  appendFileSync(DIR + "/done.txt", key + "\n");
}
appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), finished: true }) + "\n");
