import { Agent, randomAgent, captureAgent, searchAgent, materialOnlyWeights } from "../src/engine/agents";
import { DEFAULT_WEIGHTS, Weights, applyVariantWeights } from "../src/engine/eval";
import { mctsSearch } from "../src/engine/mcts";
import { readFileSync } from "node:fs";
import { loadNet } from "../src/engine/nn";
import { loadNet2 } from "../src/engine/nn2";
import { setVariant } from "../src/engine/rules";
setVariant(process.env.VARIANT ?? "std9");
applyVariantWeights(process.env.VARIANT ?? "std9");

export function makeAgent(spec: string): Agent {
  if (spec === "random") return randomAgent();
  if (spec === "capture") return captureAgent();
  if (spec.startsWith("mcts")) {
    const o: Record<string, string> = {};
    for (const kv of (spec.split(":")[1] ?? "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); o[k] = v; }
    return { name: spec, choose(p, rng) {
      const q = p.clone();
      return { move: mctsSearch(q, { timeMs: o.time ? Number(o.time) : 1e9, nodeLimit: o.nodes ? Number(o.nodes) : undefined, playoutDepth: o.pd ? Number(o.pd) : 12 }, rng).best };
    } };
  }
  if (spec.startsWith("ab")) {
    const opts: Record<string, string> = {};
    const rest = spec.split(":")[1] ?? "";
    for (const kv of rest.split(",").filter(Boolean)) { const [k, v] = kv.split("="); opts[k] = v; }
    let w: Weights = opts.w === "material" ? materialOnlyWeights() : opts.wf ? JSON.parse(readFileSync(opts.wf, "utf8")) : { ...DEFAULT_WEIGHTS };
    if (opts.nn2 && (process.env.VARIANT ?? "std9") !== "std9") throw new Error("nn2 は9×9専用");
    if (opts.nn2) w.net2 = loadNet2(JSON.parse(readFileSync(opts.nn2, "utf8")));
    if (opts.nn) { w.net = loadNet(JSON.parse(readFileSync(opts.nn, "utf8"))); w.nnScale = 2350 * Number(opts.nns ?? 1); }
    for (const key of [...Object.keys(DEFAULT_WEIGHTS), "kLoc1", "kLoc2", "symLoc", "kLoc1H"]) if (opts[key] !== undefined && true) (w as any)[key] = Number(opts[key]);
    return searchAgent(spec, {
      timeMs: opts.time ? Number(opts.time) : 1e9,
      nodeLimit: opts.nodes ? Number(opts.nodes) : undefined,
      maxDepth: opts.depth ? Number(opts.depth) : undefined,
      useLMR: opts.lmr !== "0",
      useFutility: opts.fut !== "0",
      weights: w,
    }, 18);
  }
  throw new Error("unknown agent " + spec);
}

