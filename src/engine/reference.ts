// 参照実装：高速版とは独立したロジックで、最大流（二部マッチング）により厳密候補を計算する。
// 速度は考慮しない。テスト専用。
import { COUNTS, BW, BH, NSQ, ZONE } from "./rules";

/** 容量付き二部マッチングで完全割当が存在するか */
function feasible(domains: number[]): boolean {
  const n = domains.length;
  const slotKind: number[] = [];
  for (let k = 0; k < 8; k++) for (let c = 0; c < COUNTS[k]; c++) slotKind.push(k);
  const matchSlot = new Array(slotKind.length).fill(-1);
  const tryAssign = (i: number, seen: boolean[]): boolean => {
    for (let s = 0; s < slotKind.length; s++) {
      if (!(domains[i] & (1 << slotKind[s])) || seen[s]) continue;
      seen[s] = true;
      if (matchSlot[s] < 0 || tryAssign(matchSlot[s], seen)) { matchSlot[s] = i; return true; }
    }
    return false;
  };
  for (let i = 0; i < n; i++) if (!tryAssign(i, new Array(slotKind.length).fill(false))) return false;
  return true;
}

export function refProject(domains: number[]): number[] | null {
  if (domains.some((d) => d === 0)) return null;
  if (!feasible(domains)) return null;
  return domains.map((d, i) => {
    let r = 0;
    for (let k = 0; k < 8; k++) {
      if (!(d & (1 << k))) continue;
      const t = domains.slice(); t[i] = 1 << k;
      if (feasible(t)) r |= 1 << k;
    }
    return r;
  });
}

// ---- 素朴な局面・指し手生成 ----
export interface RefPiece { side0: number; owner: number; sq: number; mask: number; promo: number; }
export interface RefPos { pieces: RefPiece[]; turn: number; winner: number; }

// 駒種ごとの動き（先手視点 [dr,dc,slide]）
const KING = [[-1,0],[-1,1],[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1]].map(([a,b]) => [a,b,0]);
const GOLD = [[-1,-1,0],[-1,0,0],[-1,1,0],[0,-1,0],[0,1,0],[1,0,0]];
const MOVES_U: number[][][] = [
  KING,
  [[-1,0,1],[1,0,1],[0,1,1],[0,-1,1]],
  [[-1,-1,1],[-1,1,1],[1,-1,1],[1,1,1]],
  GOLD,
  [[-1,-1,0],[-1,0,0],[-1,1,0],[1,-1,0],[1,1,0]],
  [[-2,-1,0],[-2,1,0]],
  [[-1,0,1]],
  [[-1,0,0]],
];
const MOVES_P: number[][][] = [
  [],
  [[-1,0,1],[1,0,1],[0,1,1],[0,-1,1],[-1,-1,0],[-1,1,0],[1,-1,0],[1,1,0]],
  [[-1,-1,1],[-1,1,1],[1,-1,1],[1,1,1],[-1,0,0],[1,0,0],[0,1,0],[0,-1,0]],
  [],
  GOLD, GOLD, GOLD, GOLD,
];

function rel(side: number, sq: number) { const r = Math.floor(sq / BW); return side === 0 ? r : BH - 1 - r; }

export interface RefMove { piece: number; to: number; promo: boolean; drop: boolean; mask: number; }

export function refGenerate(pos: RefPos): RefMove[] {
  const out: RefMove[] = [];
  if (pos.winner >= 0) return out;
  const me = pos.turn;
  const at = (sq: number) => pos.pieces.findIndex((p) => p.sq === sq);
  pos.pieces.forEach((p, idx) => {
    if (p.owner !== me || p.sq < 0) return;
    const reach = new Map<number, number>();
    for (let k = 0; k < 8; k++) {
      if (!(p.mask & (1 << k))) continue;
      const table = p.promo ? MOVES_P[k] : MOVES_U[k];
      for (const [dr0, dc0, slide] of table) {
        const dr = me === 0 ? dr0 : -dr0, dc = me === 0 ? dc0 : -dc0;
        let r = Math.floor(p.sq / BW), c = p.sq % BW;
        for (;;) {
          r += dr; c += dc;
          if (r < 0 || r >= BH || c < 0 || c >= BW) break;
          const t = r * BW + c;
          const o = at(t);
          if (o >= 0 && pos.pieces[o].owner === me) break;
          reach.set(t, (reach.get(t) ?? 0) | (1 << k));
          if (o >= 0 || !slide) break;
        }
      }
    }
    for (const [t, km] of reach) {
      if (p.promo) { out.push({ piece: idx, to: t, promo: false, drop: false, mask: km }); continue; }
      let nm = km;
      const rr = rel(me, t);
      if (rr === 0) nm &= ~((1 << 7) | (1 << 6) | (1 << 5));
      if (rr === 1) nm &= ~(1 << 5);
      if (nm) out.push({ piece: idx, to: t, promo: false, drop: false, mask: nm });
      if (rel(me, p.sq) < ZONE || rr < ZONE) {
        const pm = km & ~((1 << 0) | (1 << 3));
        if (pm) out.push({ piece: idx, to: t, promo: true, drop: false, mask: pm });
      }
    }
  });
  const seen = new Set<string>();
  pos.pieces.forEach((p, idx) => {
    if (p.owner !== me || p.sq >= 0) return;
    const key = p.side0 + ":" + p.mask;
    if (seen.has(key)) return;
    seen.add(key);
    for (let t = 0; t < NSQ; t++) {
      if (at(t) >= 0) continue;
      if (p.mask === 1 << 7) {
        const dup = pos.pieces.some((q) => q.owner === me && q.sq >= 0 && q.sq % BW === t % BW && !q.promo && q.mask === 1 << 7);
        if (dup) continue;
      }
      let nm = p.mask;
      const rr = rel(me, t);
      if (rr === 0) nm &= ~((1 << 7) | (1 << 6) | (1 << 5));
      if (rr === 1) nm &= ~(1 << 5);
      if (nm) out.push({ piece: idx, to: t, promo: false, drop: true, mask: nm });
    }
  });
  return out;
}

export function refApply(pos: RefPos, mv: RefMove): RefPos | null {
  const np: RefPos = { pieces: pos.pieces.map((p) => ({ ...p })), turn: pos.turn ^ 1, winner: pos.winner };
  const me = pos.turn;
  const capIdx = np.pieces.findIndex((p) => p.sq === mv.to);
  if (capIdx >= 0) { const c = np.pieces[capIdx]; c.owner = me; c.sq = -1; c.promo = 0; }
  const p = np.pieces[mv.piece];
  p.sq = mv.to; p.mask = mv.mask; if (mv.promo) p.promo = 1;
  const projAll = () => {
    for (let side = 0; side < 2; side++) {
      const idx = np.pieces.map((q, i) => (q.side0 === side ? i : -1)).filter((i) => i >= 0);
      const res = refProject(idx.map((i) => np.pieces[i].mask));
      if (!res) return false;
      idx.forEach((i, j) => (np.pieces[i].mask = res[j]));
    }
    return true;
  };
  if (!projAll()) return null;
  if (capIdx >= 0) {
    const c = np.pieces[capIdx];
    if (c.mask === 1) np.winner = me;
    else { c.mask &= ~1; if (!projAll()) return null; }
  }
  return np;
}

export function refKey(pos: RefPos): string {
  const board: string[] = new Array(NSQ).fill(".");
  const hand: string[] = [];
  for (const p of pos.pieces) {
    const s = `${p.side0}${p.owner}${p.promo}${p.mask.toString(16)}`;
    if (p.sq >= 0) board[p.sq] = s; else hand.push(s);
  }
  hand.sort();
  return board.join(",") + "|" + hand.join(",") + "|" + pos.turn + "|" + pos.winner;
}
