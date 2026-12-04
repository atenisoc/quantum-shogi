import { Position, mvTo } from "../src/engine/rules";
import { Agent } from "../src/engine/agents";

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface GameResult { result: number; plies: number; reason: string; } // result: 1 先手勝ち, -1 後手勝ち, 0 引分

export function playGame(a: Agent, b: Agent, openingSeed: number, openingPlies: number, gameSeed: number, maxPlies = 400): GameResult {
  const p = Position.initial();
  const orng = mulberry(openingSeed);
  const ms: number[] = [];
  for (let i = 0; i < openingPlies; i++) {
    p.generate(ms);
    // 開始局面のランダム化：駒取りを含めない静かな手から選ぶ
    const quiet = ms.filter((m) => p.board[mvTo(m)] < 0);
    p.make(quiet[Math.floor(orng() * quiet.length)]);
  }
  const rng = mulberry(gameSeed);
  while (p.winner < 0) {
    if (p.ply >= maxPlies) return { result: 0, plies: p.ply, reason: "手数上限" };
    if (p.repetitionCount() >= 4) return { result: 0, plies: p.ply, reason: "千日手" };
    p.generate(ms);
    if (ms.length === 0) return { result: p.turn === 0 ? -1 : 1, plies: p.ply, reason: "指し手なし" };
    const agent = p.turn === 0 ? a : b;
    const { move } = agent.choose(p, rng);
    p.make(move);
  }
  return { result: p.winner === 0 ? 1 : -1, plies: p.ply, reason: "王取り" };
}

