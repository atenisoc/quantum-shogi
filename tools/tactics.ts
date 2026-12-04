// 戦術テスト局面集の生成と評価
// 生成: node build/tactics.js gen [games=60] [seed=1]   → results/tactics.json
// 評価: node build/tactics.js eval <timeMs> [split=test]
import { readFileSync, writeFileSync } from "node:fs";
import { Position, mvTo, mvDrop, bit, K, R, B, NPIECE } from "../src/engine/rules";
import { Searcher } from "../src/engine/search";
import { makeAgent } from "./agentspec";

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const hasKingCapture = (p: Position) => {
  const ms: number[] = [];
  p.generate(ms, true);
  return ms.some((m) => p.mask[p.board[mvTo(m)]] === bit(K));
};

/** 厳密：手番側が3手以内（自・相・自）に王取りを強制できる初手の集合 */
function forcedWins3(p: Position): { win1: number[]; win3: number[] } {
  const ms: number[] = [];
  p.generate(ms);
  const win1 = ms.filter((m) => p.board[mvTo(m)] >= 0 && p.mask[p.board[mvTo(m)]] === bit(K));
  if (win1.length) return { win1, win3: [] };
  const win3: number[] = [];
  const rs: number[] = [];
  for (const m of ms) {
    p.make(m);
    let all = true;
    p.generate(rs);
    if (rs.length === 0) all = true; // 相手に指し手なし＝勝ち
    for (const r of rs.slice()) {
      p.make(r);
      const ok = p.winner < 0 && hasKingCapture(p);
      // 相手が王を取った場合（winner=相手）は失敗
      p.unmake();
      if (!ok) { all = false; break; }
    }
    p.unmake();
    if (all) win3.push(m);
  }
  return { win1, win3 };
}

/** 受け：相手が次に王を取れる局面で、それを防ぐ手の集合 */
function safeMoves(p: Position): { threatened: boolean; safe: number[]; total: number } {
  // 手番をパスしたと仮定した脅威の有無：相手視点で王確定駒を取れるか
  const me = p.turn;
  let threatened = false;
  for (let i = me * 20; i < me * 20 + 20; i++) {
    if (p.mask[i] === 1 && p.sq[i] >= 0) {
      // 相手の駒がこのマスへ動けるか
      const q = p as any;
      void q;
    }
  }
  const ms: number[] = [];
  p.generate(ms);
  const safe: number[] = [];
  for (const m of ms) {
    p.make(m);
    const lose = p.winner < 0 && hasKingCapture(p);
    p.unmake();
    if (!lose) safe.push(m);
  }
  threatened = safe.length < ms.length;
  return { threatened, safe, total: ms.length };
}

interface Problem { id: string; moves: number[]; solutions: number[]; kind: string; tags: string[]; split: "train" | "test"; nLegal: number; }

function tagsFor(p: Position, sol: number[], all: number[]): string[] {
  const tags: string[] = [];
  const opp = p.turn ^ 1;
  if (p.kingCandidates(opp) <= 2) tags.push("相手王候補2以下");
  // 大駒（飛・角の可能性が高い駒）取りがあるのに正解ではない
  const bigCaps = all.filter((m) => { const v = p.board[mvTo(m)]; return v >= 0 && (p.mask[v] === bit(R) || p.mask[v] === bit(B)); });
  if (bigCaps.length && !bigCaps.some((m) => sol.includes(m))) tags.push("大駒取りより王攻撃");
  let chain = false, force = false, keepUnc = false, confirmBig = false;
  for (const m of sol) {
    const k0 = p.kingCandidates(opp);
    const before = Array.from(p.mask);
    p.make(m);
    let changed = 0;
    for (let i = 0; i < NPIECE; i++) if (p.mask[i] !== before[i]) changed++;
    if (changed >= 3) chain = true;
    if (p.kingCandidates(opp) === 1 && k0 > 1) force = true;
    const pc = m & 63;
    if ((p.mask[pc] & (p.mask[pc] - 1)) !== 0) keepUnc = true;
    if (p.mask[pc] === bit(R) || p.mask[pc] === bit(B)) if (before[pc] !== p.mask[pc]) confirmBig = true;
    p.unmake();
  }
  if (chain) tags.push("連鎖収束");
  if (force) tags.push("王の強制確定");
  if (keepUnc) tags.push("候補維持");
  if (confirmBig) tags.push("飛角へ確定");
  if (sol.some((m) => mvDrop(m))) tags.push("持ち駒打ち");
  return tags;
}

function gen(games: number, seed: number) {
  const rng = mulberry(seed);
  const a = makeAgent("ab:nodes=800");
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const ms: number[] = [];
  for (let g = 0; g < games; g++) {
    const p = Position.initial();
    const hist: number[] = [];
    while (p.winner < 0 && p.ply < 300) {
      p.generate(ms);
      if (!ms.length) break;
      const all = ms.slice();
      // 局面の判定（手数を抑えるため一部のみ）
      if (p.ply >= 6 && rng() < 0.5) {
        const key = p.keyHi() + ":" + p.keyLo();
        if (!seen.has(key)) {
          seen.add(key);
          const fw = forcedWins3(p);
          const split = (p.keyLo() & 1) ? "test" : "train";
          if (fw.win1.length === 0 && fw.win3.length > 0 && fw.win3.length <= Math.max(3, all.length * 0.05)) {
            problems.push({ id: `w${problems.length}`, moves: hist.slice(), solutions: fw.win3, kind: "3手以内の王取り", tags: tagsFor(p, fw.win3, all), split, nLegal: all.length });
          } else if (fw.win1.length === 0 && fw.win3.length === 0) {
            const sm = safeMoves(p);
            if (sm.threatened && sm.safe.length > 0 && sm.safe.length <= sm.total * 0.3) {
              problems.push({ id: `d${problems.length}`, moves: hist.slice(), solutions: sm.safe, kind: "王取りの脅威を受ける", tags: tagsFor(p, sm.safe, all), split, nLegal: all.length });
            }
          }
        }
      }
      // 少しランダムに進めて多様な局面を作る
      const mv = rng() < 0.25 ? all[Math.floor(rng() * all.length)] : a.choose(p, rng).move;
      p.make(mv); hist.push(mv);
    }
    process.stderr.write(`game ${g + 1}/${games} problems=${problems.length}\n`);
  }
  writeFileSync("results/tactics.json", JSON.stringify(problems));
  const tagCount: Record<string, number> = {};
  for (const pr of problems) { tagCount[pr.kind] = (tagCount[pr.kind] ?? 0) + 1; for (const t of pr.tags) tagCount[t] = (tagCount[t] ?? 0) + 1; }
  console.log(JSON.stringify({ problems: problems.length, train: problems.filter((x) => x.split === "train").length, tagCount }));
}

function evaluateSet(timeMs: number, split: string, nodeLimit?: number) {
  const problems: Problem[] = JSON.parse(readFileSync("results/tactics.json", "utf8"));
  const s = new Searcher(18);
  const stat: Record<string, [number, number]> = {};
  const add = (k: string, ok: boolean) => { stat[k] = stat[k] ?? [0, 0]; stat[k][0] += ok ? 1 : 0; stat[k][1]++; };
  for (const pr of problems) {
    if (split !== "all" && pr.split !== split) continue;
    const p = Position.initial();
    for (const m of pr.moves) p.make(m);
    s.clear();
    const r = s.search(p, { timeMs, nodeLimit });
    const ok = pr.solutions.includes(r.best);
    add("全体", ok); add(pr.kind, ok);
    for (const t of pr.tags) add(t, ok);
  }
  const out: Record<string, string> = {};
  for (const [k, [a, n]] of Object.entries(stat)) out[k] = `${a}/${n} (${Math.round((100 * a) / n)}%)`;
  console.log(JSON.stringify({ timeMs, nodeLimit, split, result: out }));
}

const [cmd, x, y, z] = process.argv.slice(2);
if (cmd === "gen") gen(Number(x ?? 60), Number(y ?? 1));
else evaluateSet(Number(x ?? 300), y ?? "test", z ? Number(z) : undefined);
