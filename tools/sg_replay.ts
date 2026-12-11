// 将棋ったー（rule=108 量子将棋）の棋譜を自エンジンで並べ直し、ルール実装の食い違いを調べる。
// 入力: fetch.py が作る games.jsonl（1行1局）
// 使い方: node build/sg_replay.js data/sg_sample.jsonl [--out data/sg_moves.jsonl]
import * as fs from "fs";
import {
  Position, setUchifu, setAutoPromo, mvTo, mvPiece, mvPromo, mvDrop, mvMask, bit, FULL,
  K, R, B, G, S, N, L, P, maskStr, moveToString,
} from "../src/engine/rules";

const KIND: Record<string, number> = { Ou: K, Hi: R, Ka: B, Ki: G, Gi: S, Ke: N, Ky: L, Fu: P };
const PROMOTED = new Set(["fg", "Ry", "Um", "To", "Ny", "Nk", "Ng"]);
const sqOf = (x: number, y: number) => (y - 1) * 9 + (9 - x);

type Q = { xys: string[]; d: { kinds: string[][]; fulls: string[] } };

function maskOfKinds(ks: string[]): number { let m = 0; for (const k of ks) m |= bit(KIND[k]); return m; }

/** 将棋ったーの候補表示と自エンジンの候補を照合。将棋ったーは「動いた駒・持ち駒」だけを列挙し、
 *  列挙されない盤上の駒は「全種 − fulls（数が出尽くした種類）」とみなす。食い違いの説明を返す */
function compareQuantum(p: Position, q: Q[] | undefined): string[] {
  if (!q) return [];
  const diffs: string[] = [];
  for (let side = 0; side < 2; side++) {
    const qs = q[side]; if (!qs) continue;
    const def = FULL & ~maskOfKinds(qs.d.fulls);
    const boardWant = new Map<number, number>();
    const handWant: string[] = [];
    qs.xys.forEach((xy, j) => {
      const want = maskOfKinds(qs.d.kinds[j]);
      const m = /\((\d+), (\d+)\)/.exec(xy);
      if (m) boardWant.set(sqOf(+m[1], +m[2]), want);
      else { const h = /mochi(\d)-/.exec(xy); handWant.push(`持${h ? h[1] : "?"}:${maskStr(want)}`); }
    });
    const bad: string[] = [];
    const handMine: string[] = [];
    for (let i = 0; i < p.mask.length; i++) {
      if (p.side0[i] !== side) continue;
      const s = p.sq[i];
      if (s < 0) { handMine.push(`持${p.owner[i]}:${maskStr(p.mask[i])}`); continue; }
      const want = boardWant.has(s) ? boardWant.get(s)! : def;
      if (want !== p.mask[i]) bad.push(`${9 - (s % 9)}${((s / 9) | 0) + 1} 将棋ったー[${maskStr(want)}] 自[${maskStr(p.mask[i])}]`);
    }
    handWant.sort(); handMine.sort();
    if (handWant.join() !== handMine.join()) bad.push(`持駒 将棋ったー{${handWant.join(",")}} 自{${handMine.join(",")}}`);
    if (bad.length) diffs.push(`${side ? "後手" : "先手"}の駒: ${bad.join(" / ")}`);
  }
  return diffs;
}

const args = process.argv.slice(2);
const inFile = args[0];
const outIdx = args.indexOf("--out");
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;
const verbose = args.includes("-v");
setAutoPromo(false);

const lines = fs.readFileSync(inFile, "utf8").split("\n").filter(Boolean);
let games = 0, okGames = 0, moves = 0, noMatch = 0, qDiffMoves = 0, uchifuOnly = 0, ambiguous = 0;
const firstIssues: string[] = [];
const out: string[] = [];

for (const line of lines) {
  const g = JSON.parse(line);
  games++;
  const p = Position.initial();
  const enc: number[] = [];
  let bad = false, qbad = false;
  for (let i = 0; i < g.moves.length; i++) {
    const mm = g.moves[i].m;
    if (typeof mm[0] !== "number") break; // 終局マーカー
    const [, toPart, fromPart] = mm;
    const to = sqOf(toPart[0], toPart[1]);
    const isDrop = fromPart[0] === -1;
    const after: string = toPart[3][1];
    const before: string | undefined = isDrop ? undefined : fromPart[2][1];
    const promo = !isDrop && PROMOTED.has(after) && !PROMOTED.has(before!) ? 1 : 0;
    const from = isDrop ? -1 : sqOf(fromPart[0], fromPart[1]);
    const dropKind: string | undefined = isDrop ? fromPart[2] : undefined;

    const pick = (uchifu: boolean) => {
      setUchifu(uchifu);
      return p.generate([]).filter(mv => mvTo(mv) === to && mvPromo(mv) === promo && (isDrop
        ? mvDrop(mv) === 1 && (dropKind === "ff" ? true : mvMask(mv) === bit(KIND[dropKind!]))
        : mvDrop(mv) === 0 && p.sq[mvPiece(mv)] === from));
    };
    let cands = pick(true);
    if (!cands.length) { cands = pick(false); if (cands.length) { uchifuOnly++; firstIssues.push(`#${g.id} ${i + 1}手目 ${g.moves[i].disp}: 打ち歩詰め禁止ONだと指せない`); } }
    if (!cands.length) {
      noMatch++; bad = true;
      if (firstIssues.length < 15) firstIssues.push(`#${g.id} ${i + 1}手目 ${g.moves[i].disp}: 自エンジンでは合法手にない`);
      break;
    }
    // 候補が複数（持ち駒の打ち分けなど）→ 将棋ったーの候補表示と一致するものを選ぶ
    let chosen = cands[0], diffs: string[] = [];
    if (cands.length > 1) ambiguous++;
    for (const c of cands) {
      p.make(c);
      const d = compareQuantum(p, g.moves[i].q);
      if (!d.length) { chosen = c; diffs = []; p.unmake(); break; }
      if (c === cands[0]) diffs = d;
      p.unmake();
    }
    p.make(chosen);
    enc.push(chosen);
    moves++;
    if (diffs.length) {
      qDiffMoves++; qbad = true;
      if (firstIssues.length < 15) firstIssues.push(`#${g.id} ${i + 1}手目 ${g.moves[i].disp}: 候補の食い違い ${diffs.slice(0, 3).join(" / ")}`);
    }
    if (verbose) console.log(i + 1, g.moves[i].disp, moveToString(p, chosen));
  }
  if (!bad && !qbad) okGames++;
  if (outFile && !bad) out.push(JSON.stringify({ id: g.id, players: g.players, status: g.status, moves: enc, winner: p.winner }));
}
if (outFile) fs.writeFileSync(outFile, out.join("\n") + "\n");
console.log(`対局 ${games} / 完全一致 ${okGames} / 手数 ${moves}`);
console.log(`合法手にない手 ${noMatch} / 候補の食い違い ${qDiffMoves}手 / 打ち歩詰め禁止OFFでのみ合法 ${uchifuOnly} / 打ち分けなど複数候補 ${ambiguous}`);
for (const s of firstIssues) console.log("  " + s);
