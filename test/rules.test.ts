import { strict as assert } from "node:assert";
import {
  setVariant, PER, VARIANT, BW, relRank, Position, NPIECE, FULL, bit, K, R, B, G, S, N, L, P, Contradiction,
  mvPiece, mvTo, mvPromo, mvDrop, mvMask, setUchifu, setAutoPromo, AUTO_PROMO_KINDS, inZone,
} from "../src/engine/rules";
import { refProject, refGenerate, refApply, refKey, RefPos } from "../src/engine/reference";

setVariant(process.env.VARIANT ?? "std9");
setAutoPromo(false); // 参照実装・perftは通常ルール（不成あり）で比較する
console.log(`# variant=${VARIANT}`);
let seed = 12345;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (n: number) => Math.floor(rand() * n);

function fastProject(domains: number[]): number[] | null {
  const p = Position.initial();
  for (let i = 0; i < 20; i++) (p as any).mask[i] = domains[i];
  try { p.project(0); } catch (e) { if (e instanceof Contradiction) return null; throw e; }
  if (domains.some((d) => d === 0)) return null;
  return Array.from(p.mask.slice(0, 20));
}

function toRef(p: Position): RefPos {
  const pieces = [];
  for (let i = 0; i < NPIECE; i++) pieces.push({ side0: p.side0[i], owner: p.owner[i], sq: p.sq[i], mask: p.mask[i], promo: p.promo[i] });
  return { pieces, turn: p.turn, winner: p.winner };
}
function snapshot(p: Position) {
  return JSON.stringify([Array.from(p.owner), Array.from(p.sq), Array.from(p.mask), Array.from(p.promo), Array.from(p.board), p.turn, p.winner, p.keyHi(), p.keyLo()]);
}

let passed = 0;
const STD = VARIANT === "std9";
function stdOnly(name: string, fn: () => void) { if (STD) test(name, fn); else console.log(`skip - ${name}（9×9専用）`); }
function test(name: string, fn: () => void) {
  const t0 = Date.now();
  fn();
  passed++;
  console.log(`ok - ${name} (${Date.now() - t0}ms)`);
}

stdOnly("記事の例: 飛香3枚の使い切り", () => {
  const RL = bit(R) | bit(L);
  const d = [RL, RL, RL, ...new Array(17).fill(FULL)];
  const r = fastProject(d)!;
  assert.ok(r.slice(0, 3).every((x) => x === RL));
  assert.ok(r.slice(3).every((x) => (x & RL) === 0));
  const d2 = d.slice(); d2[0] = bit(R);
  const r2 = fastProject(d2)!;
  assert.equal(r2[1], bit(L)); assert.equal(r2[2], bit(L));
  assert.equal(fastProject([RL, RL, RL, RL, ...new Array(16).fill(FULL)]), null);
});

stdOnly("飛角2枚の集団独占", () => {
  const RB = bit(R) | bit(B);
  const r = fastProject([RB, RB, ...new Array(18).fill(FULL)])!;
  assert.ok(r.slice(2).every((x) => (x & RB) === 0));
});

stdOnly("Hall収束: 高速版 = 最大流参照（ランダム3000件）", () => {
  let infeasible = 0;
  for (let n = 0; n < 3000; n++) {
    // ランダム割当から上位集合を作る（feasible）か、ランダム部分集合（infeasibleもあり）
    let d: number[];
    if (rand() < 0.7) {
      const kinds: number[] = [];
      [1, 1, 1, 2, 2, 2, 2, 9].forEach((c, k) => { for (let j = 0; j < c; j++) kinds.push(k); });
      for (let i = kinds.length - 1; i > 0; i--) { const j = ri(i + 1); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
      const extraP = rand();
      d = kinds.map((k) => { let m = 1 << k; for (let x = 0; x < 8; x++) if (rand() < extraP * 0.5) m |= 1 << x; return m; });
    } else {
      d = new Array(20).fill(0).map(() => { let m = 0; while (!m) for (let x = 0; x < 8; x++) if (rand() < 0.4) m |= 1 << x; return m; });
    }
    const a = fastProject(d), b2 = refProject(d);
    if (!b2) infeasible++;
    assert.deepEqual(a, b2, `domains=${d}`);
    if (a) assert.deepEqual(fastProject(a), a, "冪等性");
  }
  console.log(`   (矛盾ケース ${infeasible} 件を含む)`);
});

function playRandomGames(games: number, maxPly: number, check: (p: Position, moves: number[]) => void) {
  const moves: number[] = [];
  for (let g = 0; g < games; g++) {
    const p = Position.initial();
    for (let ply = 0; ply < maxPly && p.winner < 0; ply++) {
      p.generate(moves);
      if (moves.length === 0) break;
      check(p, moves.slice());
      // 駒取りを少し優先してゲームを進める
      const caps = moves.filter((m) => p.board[mvTo(m)] >= 0);
      const mv = caps.length && rand() < 0.5 ? caps[ri(caps.length)] : moves[ri(moves.length)];
      p.make(mv);
    }
  }
}

test("合法手生成: 高速版 = 参照実装（ランダム対局の全局面で、結果局面集合を比較）", () => {
  setUchifu(false); // 参照実装は打ち歩詰め禁止を持たないので外して比較
  let nodes = 0;
  playRandomGames(6, 160, (p, moves) => {
    if (p.ply % 3 !== 0) return;
    nodes++;
    const ref = toRef(p);
    const refKeys = new Set<string>();
    for (const m of refGenerate(ref)) {
      const np = refApply(ref, m);
      assert.ok(np, "参照実装で矛盾する手が生成された");
      refKeys.add(refKey(np!));
    }
    const fastKeys = new Set<string>();
    for (const m of moves) { p.make(m); fastKeys.add(refKey(toRef(p))); p.unmake(); }
    assert.equal(fastKeys.size, refKeys.size, `ply ${p.ply}`);
    for (const k of fastKeys) assert.ok(refKeys.has(k));
  });
  setUchifu(true);
  console.log(`   (${nodes} 局面)`);
});

stdOnly("打ち歩詰め禁止: 実戦棋譜の101手目 ▲9四打歩（王確定・どの応手でも王取り）", () => {
  const moves = [7179538,361054,7178962,2165472,2165450,7160786,2171914,328722,2171911,66590,8277853,66398,70025,2115783,2116896,2109319,266141,6178835,266717,134419,68873,2100501,266141,2113994,150675,2110421,140947,2114656,131475,295319,2116871,2100490,265501,2102293,2116810,6049672,2106890,535816,822545,2115143,2098762,1050196,2117959,295255,278930,295319,2105735,2113866,4867030,689122,2098119,134435,2097479,803793,2097415,65822,2116682,4737558,2099722,1051172,1051152,82249,4736470,263185,541602,150227,532834,65886,82825,66462,4727702,144083,4735832,144163,532696,545731,524440,82697,524376,4227676,1067364,66441,1058084,78665,1049828,5259268,280343,1049796,4212441,34599,82654,279506,1058128,2109344,75038,34535,67422,4212485,543048,33959,4212442,528707,4203674];
  const p = Position.initial();
  for (let i = 0; i < 100; i++) p.make(moves[i]);
  setUchifu(true);
  assert.ok(!p.generate([]).includes(moves[100]), "禁止ONでは打てない");
  setUchifu(false);
  assert.ok(p.generate([]).includes(moves[100]), "禁止OFFでは打てる");
  setUchifu(true);
});

test("成れるときは成る: 候補が歩・角・飛だけなら不成を生成しない", () => {
  setAutoPromo(true);
  let checked = 0;
  playRandomGames(6, 160, (p, moves) => {
    for (const m of p.generate([])) {
      const pc = mvPiece(m);
      if (mvDrop(m) || mvPromo(m) || p.promo[pc]) continue;
      if (!(inZone(p.turn, p.sq[pc]) || inZone(p.turn, mvTo(m)))) continue;
      checked++;
      assert.ok((mvMask(m) & ~AUTO_PROMO_KINDS) !== 0, "不成が残るのは銀桂香金王を候補に含む場合だけ");
    }
  });
  setAutoPromo(false);
  console.log(`   (不成 ${checked} 手を確認)`);
});

test("make/unmake 完全一致・ハッシュ整合（ランダム対局 40局）", () => {
  let nodes = 0;
  playRandomGames(40, 300, (p, moves) => {
    const before = snapshot(p);
    for (const m of moves) {
      p.make(m);
      nodes++;
      const hi = p.keyHi(), lo = p.keyLo();
      const q = p.clone();
      assert.equal(q.keyHi(), hi); assert.equal(q.keyLo(), lo);
      // 収束の冪等性
      if (p.winner < 0) {
        const pr0 = Array.from(p.mask);
        (p as any).project(0); (p as any).project(1);
        assert.deepEqual(Array.from(p.mask), pr0);
      }
      p.unmake();
      assert.equal(snapshot(p), before);
    }
  });
  console.log(`   (${nodes} 手)`);
});

test("駒種枚数制約の維持（全局面で各陣営に完全割当が存在）", () => {
  playRandomGames(20, 300, (p) => {
    for (let side = 0; side < 2; side++) {
      const d = Array.from(p.mask.slice(side * PER, side * PER + PER));
      assert.ok(refProject(d), "割当が存在しない");
    }
  });
});

test("成り: 金・王が除外 / 打ち: 最奥段は歩香桂除外・確定二歩禁", () => {
  playRandomGames(30, 400, (p, moves) => {
    for (const m of moves) {
      const to = mvTo(m), mk = mvMask(m);
      const rr = relRank(p.turn, to);
      if (mvPromo(m)) assert.equal(mk & (bit(G) | bit(K)), 0);
      const unpromoted = mvDrop(m) || !p.promo[mvPiece(m)];
      if (unpromoted && !mvPromo(m)) {
        if (rr === 0) assert.equal(mk & (bit(P) | bit(L) | bit(N)), 0);
        if (rr === 1) assert.equal(mk & bit(N), 0);
      }
      if (mvDrop(m) && p.mask[mvPiece(m)] === bit(P)) {
        for (let i = 0; i < NPIECE; i++)
          if (p.owner[i] === p.turn && p.sq[i] >= 0 && !p.promo[i] && p.mask[i] === bit(P)) assert.notEqual(p.sq[i] % BW, to % BW);
      }
      if (mvDrop(m)) assert.equal(p.mask[mvPiece(m)] & bit(K), 0, "持ち駒に王候補が残っている");
    }
  });
});

test("王に確定した駒を取ると勝ち", () => {
  let wins = 0;
  for (let g = 0; g < 50; g++) {
    const p = Position.initial();
    const moves: number[] = [];
    for (let ply = 0; ply < 1000 && p.winner < 0; ply++) {
      p.generate(moves);
      if (!moves.length) break;
      const kc = moves.find((m) => p.board[mvTo(m)] >= 0 && p.mask[p.board[mvTo(m)]] === bit(K));
      const caps = moves.filter((m) => p.board[mvTo(m)] >= 0);
      const me = p.turn;
      p.make(kc ?? (caps.length ? caps[ri(caps.length)] : moves[ri(moves.length)]));
      if (kc !== undefined) { assert.equal(p.winner, me); wins++; }
    }
  }
  assert.ok(wins > 0);
  console.log(`   (王捕獲で終局 ${wins} 局)`);
});

function perft(p: Position, d: number): number {
  if (d === 0) return 1;
  const ms: number[] = [];
  p.generate(ms);
  if (d === 1) return ms.length;
  let n = 0;
  for (const m of ms) { p.make(m); n += p.winner >= 0 ? 1 : perft(p, d - 1); p.unmake(); }
  return n;
}
function refPerft(p: RefPos, d: number): number {
  if (d === 0) return 1;
  const ms = refGenerate(p);
  if (d === 1) return ms.length;
  let n = 0;
  for (const m of ms) { const q = refApply(p, m)!; n += q.winner >= 0 ? 1 : refPerft(q, d - 1); }
  return n;
}

test(`perft: 初期局面 参照実装と一致`, () => {
  const p = Position.initial();
  const r = toRef(p);
  for (let d = 1; d <= (STD ? 2 : 4); d++) {
    const a = perft(p, d), b2 = refPerft(r, d);
    console.log(`   perft(${d}) = ${a}  ref=${b2}`);
    assert.equal(a, b2);
  }
  const t0 = Date.now();
  const D = STD ? 3 : 5;
  const n3 = perft(p, D);
  const dt = Date.now() - t0;
  console.log(`   perft(${D}) = ${n3}  (${dt}ms, ${Math.round(n3 / Math.max(1, dt))}k nodes/s)`);
});

console.log(`\n${passed} tests passed`);
