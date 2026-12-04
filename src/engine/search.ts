// 量子将棋 探索：反復深化 + Negamax αβ + PVS + 置換表 + 静止探索
import { Position, mvTo, mvPiece, mvPromo, mvMask, mvDrop, K, bit, popcount8, attackedBy, PER } from "./rules";
import { evaluate, Weights, DEFAULT_WEIGHTS, marginals } from "./eval";
const PROBQ = new Float32Array(40 * 8);

export const WIN = 30000;
export const WIN_BOUND = WIN - 1000;
const INF = 32000;
const MAXPLY = 128;

export interface SearchOptions {
  timeMs?: number;
  maxDepth?: number;
  nodeLimit?: number;
  weights?: Weights;
  ttBits?: number;
  useLMR?: boolean;
  useFutility?: boolean;
  qsDepth?: number;
  onIter?: (info: IterInfo) => void;
}
export interface IterInfo { depth: number; score: number; best: number; pv: number[]; nodes: number; timeMs: number; }
export interface SearchResult extends IterInfo { completedDepth: number; aborted: boolean; rootScores: { move: number; score: number }[]; }

export class Searcher {
  private ttSize: number; private ttMask: number;
  private ttHi: Int32Array; private ttLo: Int32Array; private ttMove: Int32Array;
  private ttScore: Int16Array; private ttDepth: Int8Array; private ttFlag: Uint8Array;
  private killers = new Int32Array(MAXPLY * 2);
  private history = new Int32Array(64 * 81 * 2);
  private moveBuf: number[][] = [];
  private scoreBuf: number[][] = [];
  nodes = 0;
  private deadline = 0; private nodeLimit = Infinity; private aborted = false;
  private w: Weights = DEFAULT_WEIGHTS;
  private useLMR = true; private qsDepth = 8; private useFutility = true;
  private pv: Int32Array = new Int32Array(MAXPLY * MAXPLY);
  private pvLen = new Int32Array(MAXPLY);

  constructor(ttBits = 20) {
    this.ttSize = 1 << ttBits; this.ttMask = this.ttSize - 1;
    this.ttHi = new Int32Array(this.ttSize); this.ttLo = new Int32Array(this.ttSize); this.ttMove = new Int32Array(this.ttSize);
    this.ttScore = new Int16Array(this.ttSize); this.ttDepth = new Int8Array(this.ttSize); this.ttFlag = new Uint8Array(this.ttSize);
    for (let i = 0; i < MAXPLY; i++) { this.moveBuf.push([]); this.scoreBuf.push([]); }
  }
  clear() { this.ttFlag.fill(0); this.history.fill(0); this.killers.fill(0); }

  private timeUp(): boolean {
    if ((this.nodes & 1023) === 0) {
      if (Date.now() > this.deadline || this.nodes > this.nodeLimit) this.aborted = true;
    }
    return this.aborted;
  }

  /** 取られる駒の期待価値（周辺分布）＋王候補ボーナス。王確定なら最大 */
  private victimValue(p: Position, sqTo: number): number {
    const v = p.board[sqTo];
    if (v < 0) return 0;
    const m = p.mask[v];
    if (m === bit(K)) return 100000;
    marginals(p, this.w.sinkIter, PROBQ);
    const vt = p.promo[v] ? this.w.vP : this.w.vU;
    let e = 0;
    for (let k = 1; k < 8; k++) e += PROBQ[v * 8 + k] * vt[k];
    return e + PROBQ[v * 8] * 1200;
  }

  /** 着手後の駒の期待価値（現在の周辺分布を新しい候補に制限して再正規化） */
  private moverValue(p: Position, m: number): number {
    const mk = mvMask(m), pc = mvPiece(m);
    marginals(p, this.w.sinkIter, PROBQ);
    const vt = p.promo[pc] || mvPromo(m) ? this.w.vP : this.w.vU;
    let s = 0, z = 0;
    for (let k = 0; k < 8; k++) if (mk & (1 << k)) { const q = PROBQ[pc * 8 + k] + 1e-3; s += q * (k === K ? 1500 : vt[k]); z += q; }
    return z ? s / z : 0;
  }

  private orderMoves(p: Position, ms: number[], sc: number[], ttMove: number, ply: number) {
    sc.length = ms.length;
    const k1 = this.killers[ply * 2], k2 = this.killers[ply * 2 + 1];
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      let s = 0;
      if (m === ttMove) s = 1 << 29;
      else {
        const to = mvTo(m);
        const vv = this.victimValue(p, to);
        if (vv >= 100000) s = 1 << 30;
        else if (vv > 0) s = (1 << 27) + vv * 16 - popcount8[mvMask(m)];
        else if (m === k1) s = 1 << 26;
        else if (m === k2) s = (1 << 26) - 1;
        else {
          s = this.history[(mvPiece(m) * 81 + to) * 2 + p.turn];
          if (mvPromo(m)) s += 1 << 20;
        }
      }
      sc[i] = s;
    }
  }
  private pick(ms: number[], sc: number[], i: number) {
    let bi = i, bs = sc[i];
    for (let j = i + 1; j < ms.length; j++) if (sc[j] > bs) { bs = sc[j]; bi = j; }
    if (bi !== i) { const t = ms[i]; ms[i] = ms[bi]; ms[bi] = t; const u = sc[i]; sc[i] = sc[bi]; sc[bi] = u; }
    return ms[i];
  }

  /** 自分の王確定駒が相手に攻撃されているか（延長判定用） */
  private kingThreatened(p: Position): boolean {
    const me = p.turn;
    for (let i = me * PER; i < me * PER + PER; i++) {
      if (p.mask[i] !== 1 || p.sq[i] < 0) continue;
      return attackedBy(p, p.sq[i], me ^ 1);
    }
    return false;
  }

  private qsearch(p: Position, alpha: number, beta: number, ply: number, qd: number, lastTo = -1): number {
    this.nodes++;
    if (p.winner >= 0) return -(WIN - ply);
    if (this.timeUp()) return 0;
    const stand = evaluate(p, this.w);
    if (qd >= this.qsDepth || ply >= MAXPLY - 1) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const ms = this.moveBuf[ply], sc = this.scoreBuf[ply];
    p.generate(ms, true);
    if (qd >= 1) {
      // 取り返しは最も安い駒による1通りのみ（王取りは常に残す）
      let bm = -1, bv = Infinity;
      for (let i = 0; i < ms.length; i++) {
        const m = ms[i];
        const v = p.board[mvTo(m)];
        if (p.mask[v] === bit(K)) return WIN - ply - 1;
        if (mvTo(m) !== lastTo) continue;
        const mv = this.moverValue(p, m);
        if (mv < bv) { bv = mv; bm = m; }
      }
      ms.length = 0;
      if (bm >= 0) ms.push(bm);
    }
    this.orderMoves(p, ms, sc, 0, ply);
    let best = stand;
    for (let i = 0; i < ms.length; i++) {
      const m = this.pick(ms, sc, i);
      if (sc[i] >= 1 << 30) return WIN - ply - 1;
      // 2手目以降は取り返し（同じマス）のみ
      if (qd >= 1 && mvTo(m) !== lastTo) continue;
      // 簡易SEE：取る駒の期待価値より安い駒しか取れず、しかもそのマスに相手の利きがある場合は除外
      if (qd === 0 && sc[i] < 1 << 30) {
        const vv0 = this.victimValue(p, mvTo(m));
        if (this.moverValue(p, m) > vv0 + 50 && attackedBy(p, mvTo(m), p.turn ^ 1)) continue;
      }
      // 明らかに足りない駒取りの枝刈り（デルタ枝刈り）。王候補の駒取りは除外
      const vv = this.victimValue(p, mvTo(m));
      if (stand + vv + 200 < alpha) {
        const v = p.board[mvTo(m)];
        if (!((p.mask[v] & 1) && p.kingCandidates(p.side0[v]) <= 3)) continue;
      }
      p.make(m);
      const s = -this.qsearch(p, -beta, -alpha, ply + 1, qd + 1, mvTo(m));
      p.unmake();
      if (this.aborted) return 0;
      if (s > best) { best = s; if (s > alpha) { alpha = s; if (s >= beta) break; } }
    }
    return best;
  }

  private negamax(p: Position, depth: number, alpha: number, beta: number, ply: number, isPV: boolean, extended: number): number {
    this.pvLen[ply] = 0;
    if (p.winner >= 0) return -(WIN - ply);
    if (ply > 0 && p.repetitionCount() >= 2) return 0;
    if (depth <= 0) {
      if (extended < 2 && this.kingThreatened(p)) { depth = 1; extended++; }
      else return this.qsearch(p, alpha, beta, ply, 0);
    }
    this.nodes++;
    if (this.timeUp()) return 0;
    if (ply >= MAXPLY - 2) return evaluate(p, this.w);

    const hi = p.keyHi(), lo = p.keyLo();
    const idx = lo & this.ttMask;
    let ttMove = 0;
    if (this.ttFlag[idx] && this.ttHi[idx] === hi && this.ttLo[idx] === lo) {
      ttMove = this.ttMove[idx];
      if (!isPV && this.ttDepth[idx] >= depth) {
        let s = this.ttScore[idx];
        if (s > WIN_BOUND) s -= ply; else if (s < -WIN_BOUND) s += ply;
        const f = this.ttFlag[idx];
        if (f === 1 || (f === 2 && s >= beta) || (f === 3 && s <= alpha)) return s;
      }
    }
    const ms = this.moveBuf[ply], sc = this.scoreBuf[ply];
    p.generate(ms);
    if (ms.length === 0) return -(WIN - ply);
    this.orderMoves(p, ms, sc, ttMove, ply);
    const alpha0 = alpha;
    let best = -INF, bestMove = 0;
    // 末端付近の静的評価（futility / reverse futility 用）
    let futile = false;
    const kSens = this.kingSensitive(p);
    if (!isPV && depth <= 2 && this.useFutility) {
      const se = evaluate(p, this.w);
      const margin = depth === 1 ? 220 : 520;
      if (!kSens && se - margin >= beta && Math.abs(beta) < WIN_BOUND) return se - margin;
      if (se + margin <= alpha) futile = true;
    }
    const kc0 = p.kingCandidates(0), kc1 = p.kingCandidates(1);
    let quietCount = 0;
    for (let i = 0; i < ms.length; i++) {
      const m = this.pick(ms, sc, i);
      if (sc[i] >= 1 << 30) { // 王取り
        best = WIN - ply - 1; bestMove = m;
        this.pv[ply * MAXPLY] = m; this.pvLen[ply] = 1;
        break;
      }
      const quiet = sc[i] < 1 << 26 && !mvPromo(m) && p.board[mvTo(m)] < 0;
      p.make(m);
      if (quiet) {
        quietCount++;
        // 量子的に「静か」＝他駒の収束も王候補数の変化も起きない手
        const qQuiet = p.lastChangeCount() <= 1 && p.kingCandidates(0) === kc0 && p.kingCandidates(1) === kc1;
        if (qQuiet && best > -WIN_BOUND && (futile || (depth <= 2 && !isPV && !kSens && quietCount > (depth === 1 ? 6 : 16) && this.useFutility))) {
          p.unmake();
          continue;
        }
      }
      let s: number;
      if (i === 0) s = -this.negamax(p, depth - 1, -beta, -alpha, ply + 1, isPV, extended);
      else {
        // LMR：静かな手のみ、王候補が大きく変動しない場合に限定
        let r = 0;
        if (this.useLMR && depth >= 2 && i >= 8 && quiet && !this.kingSensitive(p)) r = i >= 24 ? 2 : 1;
        s = -this.negamax(p, depth - 1 - r, -alpha - 1, -alpha, ply + 1, false, extended);
        if (r && s > alpha && !this.aborted) s = -this.negamax(p, depth - 1, -alpha - 1, -alpha, ply + 1, false, extended);
        if (s > alpha && s < beta && !this.aborted) s = -this.negamax(p, depth - 1, -beta, -alpha, ply + 1, true, extended);
      }
      p.unmake();
      if (this.aborted) return 0;
      if (s > best) {
        best = s; bestMove = m;
        if (s > alpha) {
          alpha = s;
          // PV更新
          const base = ply * MAXPLY, nb = (ply + 1) * MAXPLY;
          this.pv[base] = m;
          const n = this.pvLen[ply + 1];
          for (let j = 0; j < n; j++) this.pv[base + 1 + j] = this.pv[nb + j];
          this.pvLen[ply] = n + 1;
          if (s >= beta) {
            if (quiet) {
              if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
              const h = (mvPiece(m) * 81 + mvTo(m)) * 2 + p.turn;
              this.history[h] += depth * depth;
              if (this.history[h] > 1 << 18) for (let j = 0; j < this.history.length; j++) this.history[j] >>= 1;
            }
            break;
          }
        }
      }
    }
    // 置換表へ保存
    let st = best;
    if (st > WIN_BOUND) st += ply; else if (st < -WIN_BOUND) st -= ply;
    this.ttHi[idx] = hi; this.ttLo[idx] = lo; this.ttMove[idx] = bestMove;
    this.ttScore[idx] = st; this.ttDepth[idx] = depth;
    this.ttFlag[idx] = best >= beta ? 2 : best > alpha0 ? 1 : 3;
    return best;
  }

  /** 直前の着手で王候補が4以下の陣営がある等、枝刈りを抑制すべき局面 */
  private kingSensitive(p: Position): boolean {
    return p.kingCandidates(0) <= 4 || p.kingCandidates(1) <= 4;
  }

  /** 静止探索値（学習用）。手番側視点 */
  quiesce(p: Position, w: Weights): number {
    this.w = w; this.deadline = Infinity; this.nodeLimit = Infinity; this.aborted = false; this.qsDepth = 6;
    return this.qsearch(p, -INF, INF, 0, 0);
  }

  search(p: Position, opt: SearchOptions = {}): SearchResult {
    this.w = opt.weights ?? DEFAULT_WEIGHTS;
    this.useLMR = opt.useLMR ?? true;
    this.useFutility = opt.useFutility ?? true;
    this.qsDepth = opt.qsDepth ?? 6;
    const t0 = Date.now();
    this.deadline = t0 + (opt.timeMs ?? 1000);
    this.nodeLimit = opt.nodeLimit ?? Infinity;
    this.aborted = false; this.nodes = 0;
    this.killers.fill(0);
    for (let j = 0; j < this.history.length; j++) this.history[j] >>= 2;
    const maxDepth = opt.maxDepth ?? 64;
    const rootMoves: number[] = [];
    p.generate(rootMoves);
    const res: SearchResult = { depth: 0, completedDepth: 0, score: 0, best: rootMoves[0] ?? 0, pv: [], nodes: 0, timeMs: 0, aborted: false, rootScores: [] };
    if (rootMoves.length === 0) return res;
    // 即勝ち
    for (const m of rootMoves) {
      const v = p.board[mvTo(m)];
      if (v >= 0 && p.mask[v] === bit(K)) { res.best = m; res.score = WIN - 1; res.pv = [m]; res.completedDepth = 1; return res; }
    }
    const scores = new Map<number, number>();
    let prevScore = 0;
    for (let d = 1; d <= maxDepth; d++) {
      // アスピレーション窓
      let a = -INF, bta = INF;
      if (d >= 4 && Math.abs(prevScore) < WIN_BOUND) { a = prevScore - 120; bta = prevScore + 120; }
      let score: number;
      for (;;) {
        score = this.rootSearch(p, rootMoves, d, a, bta, scores);
        if (this.aborted) break;
        if (score <= a) { a = -INF; continue; }
        if (score >= bta) { bta = INF; continue; }
        break;
      }
      const best = rootMoves[0];
      if (this.aborted) {
        // 途中結果：前回最善手から順に探索しているので、更新されていれば採用
        if (this.partialBest && this.partialScore > prevScore - 30) { res.best = this.partialBest; res.score = this.partialScore; }
        break;
      }
      prevScore = score;
      res.best = best; res.score = score; res.depth = d; res.completedDepth = d;
      res.pv = Array.from(this.pv.slice(0, this.pvLen[0]));
      if (res.pv[0] !== best) res.pv = [best];
      res.nodes = this.nodes; res.timeMs = Date.now() - t0;
      opt.onIter?.({ depth: d, score, best, pv: res.pv, nodes: this.nodes, timeMs: res.timeMs });
      if (Math.abs(score) > WIN_BOUND) break;
      if (Date.now() - t0 > (opt.timeMs ?? 1000) * 0.55) break; // 次の深さは間に合わない見込み
    }
    res.nodes = this.nodes; res.timeMs = Date.now() - t0; res.aborted = this.aborted;
    res.rootScores = rootMoves.map((m) => ({ move: m, score: scores.get(m) ?? -INF })).sort((x, y) => y.score - x.score);
    return res;
  }
  private partialBest = 0; private partialScore = -INF;

  private rootSearch(p: Position, moves: number[], depth: number, alpha: number, beta: number, scores: Map<number, number>): number {
    this.partialBest = 0; this.partialScore = -INF;
    let best = -INF;
    const order: { m: number; s: number }[] = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      p.make(m);
      let s: number;
      if (i === 0) s = -this.negamax(p, depth - 1, -beta, -alpha, 1, true, 0);
      else {
        s = -this.negamax(p, depth - 1, -Math.max(alpha, best) - 1, -Math.max(alpha, best), 1, false, 0);
        if (s > Math.max(alpha, best) && s < beta && !this.aborted) s = -this.negamax(p, depth - 1, -beta, -Math.max(alpha, best), 1, true, 0);
      }
      p.unmake();
      if (this.aborted) break;
      scores.set(m, s);
      order.push({ m, s: i === 0 ? s + 1 : s });
      if (s > best) {
        best = s;
        this.partialBest = m; this.partialScore = s;
        const n = this.pvLen[1];
        this.pv[0] = m;
        for (let j = 0; j < n; j++) this.pv[1 + j] = this.pv[MAXPLY + j];
        this.pvLen[0] = n + 1;
        if (s >= beta) break;
      }
    }
    if (!this.aborted) {
      // 次の反復の並び順：今回のスコア順（未探索手は後ろ）
      const searched = new Set(order.map((o) => o.m));
      const rest = moves.filter((m) => !searched.has(m)).map((m) => ({ m, s: (scores.get(m) ?? -INF) - 1 }));
      const all = order.concat(rest).sort((x, y) => y.s - x.s);
      for (let i = 0; i < moves.length; i++) moves[i] = all[i].m;
    }
    return best;
  }
}

export function scoreToString(s: number): string {
  if (s > WIN_BOUND) return `王取りまで${WIN - s}手`;
  if (s < -WIN_BOUND) return `被王取りまで${WIN + s}手`;
  return (s > 0 ? "+" : "") + s;
}
// 未使用警告回避
void mvDrop;
