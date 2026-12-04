// 量子将棋 ルールエンジン（将棋ったー方式）
// 座標: sq = r*BW + c。r=0 が上端（後手陣の1段目）、c=0 が左端の筋（先手から見て左）。
// 盤サイズ・駒構成は setVariant() で切り替える（std9=量子将棋, mini5=量子5五将棋）。
// 駒種ビット: 0王 1飛 2角 3金 4銀 5桂 6香 7歩

export const K = 0, R = 1, B = 2, G = 3, S = 4, N = 5, L = 6, P = 7;
export const KIND_NAMES = ["王", "飛", "角", "金", "銀", "桂", "香", "歩"];
export const PROMO_NAMES = ["", "竜", "馬", "", "全", "圭", "杏", "と"];
export let COUNTS = [1, 1, 1, 2, 2, 2, 2, 9];
export let FULL = 0xff;
export const bit = (k: number) => 1 << k;
export let NPIECE = 40;
export let PER = 20;      // 1陣営の駒数
export let BW = 9, BH = 9, NSQ = 81;
export let ZONE = 3;      // 敵陣の段数
export let DEAD0 = 0, DEAD1 = 0; // 最奥段・2段目で除外する駒種（不成・打ち）
export let VARIANT = "std9";
export const HAND = -1;
/** 打ち歩詰め禁止（王が1枚に確定しているときのみ判定）。オプション */
export let RULE_UCHIFU = true;
export function setUchifu(on: boolean) { RULE_UCHIFU = on; }
/** 成れるときは成る：候補が歩・角・飛だけなら「不成」を生成しない（銀・桂・香や、候補を残すための不成は選べる） */
export let RULE_AUTOPROMO = true;
export function setAutoPromo(on: boolean) { RULE_AUTOPROMO = on; }
export const SENTE = 0, GOTE = 1;

export const popcount8 = new Uint8Array(256);
for (let i = 0; i < 256; i++) popcount8[i] = (i & 1) + popcount8[i >> 1];
export const singleKind = new Int8Array(256).fill(-1);
for (let k = 0; k < 8; k++) singleKind[1 << k] = k;

// 部分集合ごとの容量
export const CAP = new Uint8Array(256);
function computeCap() {
  CAP[0] = 0;
  for (let t = 1; t < 256; t++) {
    const low = t & -t;
    CAP[t] = CAP[t ^ low] + COUNTS[31 - Math.clz32(low)];
  }
}

// 方向: 0北 1北東 2東 3南東 4南 5南西 6西 7北西 8桂右 9桂左（先手視点、北=前）
const DR = [-1, -1, 0, 1, 1, 1, 0, -1, -2, -2];
const DC = [0, 1, 1, 1, 0, -1, -1, -1, 1, -1];
const b = bit;
// 1歩で到達できる駒種（成っていない駒）
const STEP_U = [
  b(K) | b(R) | b(G) | b(S) | b(L) | b(P),
  b(K) | b(B) | b(G) | b(S),
  b(K) | b(R) | b(G),
  b(K) | b(B) | b(S),
  b(K) | b(R) | b(G),
  b(K) | b(B) | b(S),
  b(K) | b(R) | b(G),
  b(K) | b(B) | b(G) | b(S),
  b(N), b(N),
];
// 2マス以上のスライド
const RAY_U = [b(R) | b(L), b(B), b(R), b(B), b(R), b(B), b(R), b(B), 0, 0];
const GOLDISH = b(S) | b(N) | b(L) | b(P);
// 成駒（駒種は元の駒種ビットで表す）
const STEP_P = [
  b(R) | b(B) | GOLDISH,
  b(R) | b(B) | GOLDISH,
  b(R) | b(B) | GOLDISH,
  b(R) | b(B),
  b(R) | b(B) | GOLDISH,
  b(R) | b(B),
  b(R) | b(B) | GOLDISH,
  b(R) | b(B) | GOLDISH,
  0, 0,
];
const RAY_P = [b(R), b(B), b(R), b(B), b(R), b(B), b(R), b(B), 0, 0];
export const STEP = [STEP_U, STEP_P];
export const RAY = [RAY_U, RAY_P];
export const PROMOTABLE = b(R) | b(B) | b(S) | b(N) | b(L) | b(P);
/** 成らない理由がほぼない駒種（自動で成る） */
export const AUTO_PROMO_KINDS = b(R) | b(B) | b(P);

// NB[side][sq*10+dir] = 隣接先 or -1
export const NB: Int8Array[] = [new Int8Array(810), new Int8Array(810)];
function computeNB() {
  for (let side = 0; side < 2; side++) {
    NB[side].fill(-1);
    for (let sq = 0; sq < NSQ; sq++) {
      const r = (sq / BW) | 0, c = sq % BW;
      for (let d = 0; d < 10; d++) {
        const sgn = side === 0 ? 1 : -1;
        const r2 = r + DR[d] * sgn, c2 = c + DC[d] * sgn;
        NB[side][sq * 10 + d] = r2 >= 0 && r2 < BH && c2 >= 0 && c2 < BW ? r2 * BW + c2 : -1;
      }
    }
  }
}

/** 所有者から見た段（0=敵陣最奥、8=自陣最奥） */
export const relRank = (side: number, sq: number) => (side === 0 ? (sq / BW) | 0 : BH - 1 - ((sq / BW) | 0));
export const inZone = (side: number, sq: number) => relRank(side, sq) < ZONE;

/** 行き所のない駒による除外 */
export function deadEndFilter(side: number, sq: number, m: number): number {
  const rr = relRank(side, sq);
  if (rr === 0) return m & ~DEAD0;
  if (rr === 1) return m & ~DEAD1;
  return m;
}

// 初期配置（先手側。後手は盤の180度回転）
export let INITIAL_SQ_SENTE: number[] = [];

/** 対局の種類を切り替える。全モジュールがこの値を参照する */
export function setVariant(name: string) {
  VARIANT = name;
  if (name === "mini5") {
    // 量子5五将棋：5×5、王飛角金銀歩 各1枚。成りは最奥1段。行き所のない駒は歩のみ
    BW = 5; BH = 5; NSQ = 25; PER = 6; NPIECE = 12; ZONE = 1;
    COUNTS = [1, 1, 1, 1, 1, 0, 0, 1];
    FULL = 0xff & ~(bit(N) | bit(L));
    DEAD0 = bit(P); DEAD1 = 0;
    // 先手：5五王 4五金 3五銀 2五角 1五飛、5四歩
    INITIAL_SQ_SENTE = [20, 21, 22, 23, 24, 15];
  } else {
    BW = 9; BH = 9; NSQ = 81; PER = 20; NPIECE = 40; ZONE = 3;
    COUNTS = [1, 1, 1, 2, 2, 2, 2, 9];
    FULL = 0xff;
    DEAD0 = bit(P) | bit(L) | bit(N); DEAD1 = bit(N);
    INITIAL_SQ_SENTE = [];
    for (let c = 0; c < 9; c++) INITIAL_SQ_SENTE.push(8 * 9 + c);
    INITIAL_SQ_SENTE.push(7 * 9 + 1, 7 * 9 + 7);
    for (let c = 0; c < 9; c++) INITIAL_SQ_SENTE.push(6 * 9 + c);
  }
  computeCap();
  computeNB();
}
setVariant("std9");

// Zobrist
function rng32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) | 0;
  };
}
const rnd = rng32(20261202);
// board key index: ((((sq*2+side0)*2+owner)*2+promo)*256+mask)
const ZB_SIZE = 81 * 8 * 256;
const ZB_HI = new Int32Array(ZB_SIZE), ZB_LO = new Int32Array(ZB_SIZE);
for (let i = 0; i < ZB_SIZE; i++) { ZB_HI[i] = rnd(); ZB_LO[i] = rnd(); }
const ZH_HI = new Int32Array(4 * 256), ZH_LO = new Int32Array(4 * 256);
for (let i = 0; i < 1024; i++) { ZH_HI[i] = rnd(); ZH_LO[i] = rnd(); }
const ZT_HI = rnd(), ZT_LO = rnd();

// 指し手エンコード: piece(6) | to(7)<<6 | promo<<13 | drop<<14 | mask(8)<<15
export const mvPiece = (m: number) => m & 63;
export const mvTo = (m: number) => (m >>> 6) & 127;
export const mvPromo = (m: number) => (m >>> 13) & 1;
export const mvDrop = (m: number) => (m >>> 14) & 1;
export const mvMask = (m: number) => (m >>> 15) & 255;
export const encodeMove = (pc: number, to: number, promo: number, drop: number, mask: number) =>
  pc | (to << 6) | (promo << 13) | (drop << 14) | (mask << 15);

export class Contradiction extends Error {}

const MAXPLY = 2048;
const LOGSIZE = 1 << 16;

export class Position {
  side0 = new Uint8Array(40);
  owner = new Uint8Array(40);
  sq = new Int8Array(40);
  mask = new Uint8Array(40);
  promo = new Uint8Array(40);
  board = new Int8Array(81).fill(-1);
  turn = 0;
  winner = -1; // 0/1 勝者, 2 引き分け
  ply = 0;
  hHi = 0; hLo = 0; // board(xor)+hand(add) を合成した値は key() で取得
  bxHi = 0; bxLo = 0; haHi = 0; haLo = 0;

  // undo
  private logPiece = new Int8Array(LOGSIZE);
  private logMask = new Uint8Array(LOGSIZE);
  logN = 0;
  private uMove = new Int32Array(MAXPLY);
  private uCap = new Int8Array(MAXPLY);
  private uFrom = new Int8Array(MAXPLY);
  private uPromo = new Uint8Array(MAXPLY);
  private uLog = new Int32Array(MAXPLY);
  private uWinner = new Int8Array(MAXPLY);
  private uHash = new Int32Array(MAXPLY * 4);
  histHi = new Int32Array(MAXPLY + 1);
  histLo = new Int32Array(MAXPLY + 1);
  // 最後に収束処理で変化した駒の記録（UI・解説用）
  private cnt = new Int32Array(256);
  private tight = new Int32Array(256);

  static initial(): Position {
    const p = new Position();
    for (let i = 0; i < NPIECE; i++) {
      const side = i < PER ? 0 : 1;
      const s = INITIAL_SQ_SENTE[i % PER];
      const sq = side === 0 ? s : NSQ - 1 - s;
      p.side0[i] = side; p.owner[i] = side; p.sq[i] = sq; p.mask[i] = FULL; p.promo[i] = 0;
      p.board[sq] = i;
    }
    p.recomputeHash();
    p.histHi[0] = p.keyHi(); p.histLo[0] = p.keyLo();
    return p;
  }

  clone(): Position {
    const p = new Position();
    p.side0.set(this.side0); p.owner.set(this.owner); p.sq.set(this.sq); p.mask.set(this.mask);
    p.promo.set(this.promo); p.board.set(this.board);
    p.turn = this.turn; p.winner = this.winner; p.ply = 0;
    p.recomputeHash();
    p.histHi[0] = p.keyHi(); p.histLo[0] = p.keyLo();
    return p;
  }

  private zIdx(i: number) {
    return ((((this.sq[i] * 2 + this.side0[i]) * 2 + this.owner[i]) * 2 + this.promo[i]) * 256) + this.mask[i];
  }
  private hIdx(i: number) { return ((this.owner[i] * 2 + this.side0[i]) * 256) + this.mask[i]; }
  private hashOut(i: number) {
    if (this.sq[i] >= 0) { const z = this.zIdx(i); this.bxHi ^= ZB_HI[z]; this.bxLo ^= ZB_LO[z]; }
    else { const z = this.hIdx(i); this.haHi = (this.haHi - ZH_HI[z]) | 0; this.haLo = (this.haLo - ZH_LO[z]) | 0; }
  }
  private hashIn(i: number) {
    if (this.sq[i] >= 0) { const z = this.zIdx(i); this.bxHi ^= ZB_HI[z]; this.bxLo ^= ZB_LO[z]; }
    else { const z = this.hIdx(i); this.haHi = (this.haHi + ZH_HI[z]) | 0; this.haLo = (this.haLo + ZH_LO[z]) | 0; }
  }
  recomputeHash() {
    this.bxHi = this.bxLo = this.haHi = this.haLo = 0;
    for (let i = 0; i < NPIECE; i++) this.hashIn(i);
  }
  keyHi() { return (this.bxHi ^ this.haHi ^ (this.turn ? ZT_HI : 0)) | 0; }
  keyLo() { return (this.bxLo ^ this.haLo ^ (this.turn ? ZT_LO : 0)) | 0; }

  private setMask(i: number, m: number) {
    this.logPiece[this.logN] = i; this.logMask[this.logN] = this.mask[i]; this.logN++;
    this.hashOut(i); this.mask[i] = m; this.hashIn(i);
  }

  /** Hallの定理による厳密収束（初期陣営 side の20枚）。SOS DPで O(8*256 + 20*|tight|)。 */
  project(side: number) {
    const cnt = this.cnt;
    cnt.fill(0);
    const base = side * PER, end = base + PER;
    // 注意: 駒IDは 0..PER-1 が先手陣営、PER..2PER-1 が後手陣営（初期陣営は不変）
    for (let i = base; i < end; i++) cnt[this.mask[i]]++;
    for (let bb = 0; bb < 8; bb++) {
      const bm = 1 << bb;
      for (let t = 1; t < 256; t++) if (t & bm) cnt[t] += cnt[t ^ bm];
    }
    let nt = 0;
    for (let t = 1; t < 255; t++) {
      const f = cnt[t];
      if (f > CAP[t]) throw new Contradiction("Hall違反");
      if (f === CAP[t] && f > 0) this.tight[nt++] = t;
    }
    if (nt === 0) return;
    for (let i = base; i < end; i++) {
      const d = this.mask[i];
      let rem = 0;
      for (let j = 0; j < nt; j++) { const t = this.tight[j]; if (d & ~t) rem |= t; }
      const nd = d & ~rem;
      if (nd !== d) {
        if (nd === 0) throw new Contradiction("候補が空");
        this.setMask(i, nd);
      }
    }
  }

  /** 指し手生成（全合法手）。収束が厳密に保たれているので、候補が空でない手はすべて合法。 */
  generate(out: number[], capturesOnly = false): number[] {
    out.length = 0;
    if (this.winner >= 0) return out;
    const me = this.turn;
    const board = this.board, owner = this.owner;
    const nb = NB[me];
    const acc = ACC, touched = TOUCHED;
    for (let pc = 0; pc < NPIECE; pc++) {
      if (owner[pc] !== me) continue;
      const from = this.sq[pc];
      if (from < 0) continue;
      const m = this.mask[pc], f = this.promo[pc];
      const step = STEP[f], ray = RAY[f];
      let nT = 0;
      for (let d = 0; d < 10; d++) {
        const sm = step[d] & m, rm = ray[d] & m;
        if (!(sm | rm)) continue;
        let t = nb[from * 10 + d];
        if (t < 0) continue;
        let occ = board[t];
        if (occ >= 0 && owner[occ] === me) continue;
        if (sm) { if (!acc[t]) touched[nT++] = t; acc[t] |= sm; }
        if (rm && occ < 0) {
          for (;;) {
            t = nb[t * 10 + d];
            if (t < 0) break;
            occ = board[t];
            if (occ >= 0 && owner[occ] === me) break;
            if (!acc[t]) touched[nT++] = t;
            acc[t] |= rm;
            if (occ >= 0) break;
          }
        }
      }
      const fromZone = inZone(me, from);
      for (let j = 0; j < nT; j++) {
        const t = touched[j];
        const km = acc[t];
        acc[t] = 0;
        const occ = board[t];
        if (capturesOnly && occ < 0) continue;
        if (f) {
          out.push(encodeMove(pc, t, 0, 0, km));
        } else {
          const canPromo = (fromZone || inZone(me, t)) && (km & PROMOTABLE);
          let nm = deadEndFilter(me, t, km);
          if (canPromo && RULE_AUTOPROMO && (nm & ~AUTO_PROMO_KINDS) === 0) nm = 0; // 不成で残る候補が歩角飛だけなら成る一択
          if (nm) out.push(encodeMove(pc, t, 0, 0, nm));
          if (canPromo) {
            const pm = km & PROMOTABLE;
            out.push(encodeMove(pc, t, 1, 0, pm));
          }
        }
      }
    }
    if (capturesOnly) return out;
    // 打ち（同一の(初期陣営,候補)は1つにまとめる）
    let seen0 = 0n, seen1 = 0n;
    const pawnFile = PAWNFILE;
    let pawnComputed = false;
    for (let pc = 0; pc < NPIECE; pc++) {
      if (owner[pc] !== me || this.sq[pc] !== HAND) continue;
      const m = this.mask[pc];
      const sd = this.side0[pc];
      const key = 1n << BigInt(m);
      if (sd === 0) { if (seen0 & key) continue; seen0 |= key; }
      else { if (seen1 & key) continue; seen1 |= key; }
      const confirmedPawn = m === bit(P);
      if (confirmedPawn && !pawnComputed) {
        pawnComputed = true;
        pawnFile.fill(0);
        for (let i = 0; i < NPIECE; i++) {
          if (owner[i] === me && this.sq[i] >= 0 && !this.promo[i] && this.mask[i] === bit(P)) pawnFile[this.sq[i] % BW] = 1;
        }
      }
      for (let t = 0; t < NSQ; t++) {
        if (board[t] >= 0) continue;
        if (confirmedPawn && pawnFile[t % BW]) continue;
        const nm = deadEndFilter(me, t, m);
        if (nm) out.push(encodeMove(pc, t, 0, 1, nm));
      }
    }
    if (RULE_UCHIFU && !this.inUchifu) this.filterUchifu(out);
    return out;
  }

  /** 手番側の王が1枚に確定していて、どう指しても次に王を取られる（または指す手がない）なら true。
   *  ルール上は王を取って終局だが、UIで「詰み」として早めに終局させるために使う。 */
  confirmedKingMated(): boolean {
    if (this.winner >= 0) return false;
    const me = this.turn, opp = me ^ 1;
    let kp = -1;
    for (let i = me * PER; i < me * PER + PER; i++) {
      if (this.mask[i] & 1) { if (kp >= 0) return false; kp = i; }
    }
    if (kp < 0 || this.sq[kp] < 0) return false;
    const ms: number[] = [];
    this.generate(ms);
    for (const m of ms) {
      this.make(m);
      const safe = this.winner === me || (this.winner < 0 && this.sq[kp] >= 0 && !attackedBy(this, this.sq[kp], opp));
      this.unmake();
      if (safe) return false;
    }
    return true;
  }

  inUchifu = false;
  /** 打ち歩詰めの手を除く：相手の王が1枚に確定し、歩に確定した持ち駒をその王の正面に打って、
   *  相手のどの応手でも王が取られる（または相手に指し手がない）場合は反則。 */
  private filterUchifu(out: number[]) {
    const me = this.turn, opp = me ^ 1;
    let kp = -1;
    for (let i = opp * PER; i < opp * PER + PER; i++) {
      if (this.mask[i] & 1) { if (kp >= 0) return; kp = i; }
    }
    if (kp < 0 || this.sq[kp] < 0) return;
    const t = this.sq[kp] + (me === 0 ? BW : -BW);
    if (t < 0 || t >= NSQ || this.board[t] >= 0) return;
    let w = 0;
    for (let j = 0; j < out.length; j++) {
      const mv = out[j];
      if (mvDrop(mv) && mvTo(mv) === t && mvMask(mv) === bit(P) && this.isUchifuMate(mv, kp)) continue;
      out[w++] = mv;
    }
    out.length = w;
  }
  isUchifuMate(mv: number, kp: number): boolean {
    const me = this.turn;
    this.inUchifu = true;
    this.make(mv);
    const rep: number[] = [];
    this.generate(rep);
    let mate = true;
    for (const r of rep) {
      this.make(r);
      const ok = this.winner < 0 && this.sq[kp] >= 0 && attackedBy(this, this.sq[kp], me);
      this.unmake();
      if (!ok) { mate = false; break; }
    }
    this.unmake();
    this.inUchifu = false;
    return mate;
  }

  make(mv: number) {
    const ply = this.ply;
    const pc = mvPiece(mv), to = mvTo(mv), pr = mvPromo(mv), nm = mvMask(mv);
    const me = this.turn;
    this.uMove[ply] = mv;
    this.uFrom[ply] = this.sq[pc];
    this.uPromo[ply] = this.promo[pc];
    this.uLog[ply] = this.logN;
    this.uWinner[ply] = this.winner;
    const h = ply * 4;
    this.uHash[h] = this.bxHi; this.uHash[h + 1] = this.bxLo; this.uHash[h + 2] = this.haHi; this.uHash[h + 3] = this.haLo;
    const cap = this.board[to];
    this.uCap[ply] = cap;
    this.capPromo[ply] = cap >= 0 ? this.promo[cap] : 0;
    if (cap >= 0) {
      this.hashOut(cap);
      this.owner[cap] = me; this.sq[cap] = HAND; this.promo[cap] = 0;
      this.hashIn(cap);
    }
    this.hashOut(pc);
    const from = this.sq[pc];
    if (from >= 0) this.board[from] = -1;
    this.board[to] = pc;
    this.sq[pc] = to;
    if (pr) this.promo[pc] = 1;
    this.hashIn(pc);
    // 1) 移動側の収束を先に行う
    if (nm !== this.mask[pc]) { this.setMask(pc, nm); this.project(this.side0[pc]); }
    // 2) 取られた駒：収束後に王へ確定していれば王取り（勝ち）。そうでなければ王候補を消して収束
    if (cap >= 0) {
      const cm = this.mask[cap];
      if (cm === bit(K)) this.winner = me;
      else if (cm & bit(K)) { this.setMask(cap, cm & ~bit(K)); this.project(this.side0[cap]); }
    }
    this.turn ^= 1;
    this.ply = ply + 1;
    this.histHi[this.ply] = this.keyHi(); this.histLo[this.ply] = this.keyLo();
  }

  unmake() {
    const ply = --this.ply;
    const mv = this.uMove[ply];
    const pc = mvPiece(mv), to = mvTo(mv);
    const start = this.uLog[ply];
    for (let j = this.logN - 1; j >= start; j--) this.mask[this.logPiece[j]] = this.logMask[j];
    this.logN = start;
    const from = this.uFrom[ply];
    this.sq[pc] = from;
    if (from >= 0) this.board[from] = pc;
    this.promo[pc] = this.uPromo[ply];
    const cap = this.uCap[ply];
    this.board[to] = cap;
    this.turn ^= 1;
    if (cap >= 0) {
      this.owner[cap] = this.turn ^ 1; this.sq[cap] = to;
      // 取られた駒の成り状態を復元
      this.promo[cap] = this.capPromo[ply];
    }
    this.winner = this.uWinner[ply];
    const h = ply * 4;
    this.bxHi = this.uHash[h]; this.bxLo = this.uHash[h + 1]; this.haHi = this.uHash[h + 2]; this.haLo = this.uHash[h + 3];
  }
  capPromo = new Uint8Array(MAXPLY);

  /** 千日手判定（暫定：同一局面4回で引き分け）。直近の繰り返し回数を返す */
  repetitionCount(): number {
    const hi = this.histHi[this.ply], lo = this.histLo[this.ply];
    let c = 0;
    for (let p = this.ply; p >= 0; p -= 2) if (this.histHi[p] === hi && this.histLo[p] === lo) c++;
    return c;
  }

  /** 直前の着手で候補が変化した駒の数（移動駒自身を含む） */
  lastChangeCount(): number { return this.ply > 0 ? this.logN - this.uLog[this.ply - 1] : 0; }

  /** 評価・学習用の軽量スナップショット（40駒×4 + 手番） */
  snapshot(): Int8Array {
    const a = new Int8Array(NPIECE * 4 + 1);
    for (let i = 0; i < NPIECE; i++) { a[i * 4] = this.sq[i]; a[i * 4 + 1] = this.owner[i]; a[i * 4 + 2] = this.mask[i]; a[i * 4 + 3] = this.promo[i]; }
    a[NPIECE * 4] = this.turn;
    return a;
  }
  /** スナップショットを読み込む（履歴はリセット） */
  loadSnapshot(a: Int8Array) {
    this.board.fill(-1);
    for (let i = 0; i < NPIECE; i++) {
      this.sq[i] = a[i * 4]; this.owner[i] = a[i * 4 + 1]; this.mask[i] = a[i * 4 + 2] & 255; this.promo[i] = a[i * 4 + 3];
      this.side0[i] = i < PER ? 0 : 1;
      if (this.sq[i] >= 0) this.board[this.sq[i]] = i;
    }
    this.turn = a[NPIECE * 4]; this.winner = -1; this.ply = 0; this.logN = 0;
    this.recomputeHash();
    this.histHi[0] = this.keyHi(); this.histLo[0] = this.keyLo();
  }

  kingCandidates(side: number): number {
    let c = 0;
    const base = side * PER;
    for (let i = base; i < base + PER; i++) if (this.mask[i] & 1) c++;
    return c;
  }
}

const ACC = new Uint8Array(81);
const TOUCHED = new Int32Array(81);
const PAWNFILE = new Uint8Array(9);

export function moveToString(p: Position, mv: number): string {
  const pc = mvPiece(mv), to = mvTo(mv);
  const file = BW - (to % BW), rank = ((to / BW) | 0) + 1;
  const kanjiRank = "一二三四五六七八九"[rank - 1];
  const nm = mvMask(mv);
  const mark = p.turn === 0 ? "▲" : "△";
  let s = `${mark}${file}${kanjiRank}`;
  if (mvDrop(mv)) s += "打";
  else {
    const from = p.sq[pc];
    s += `(${BW - (from % BW)}${((from / BW) | 0) + 1})`;
    if (mvPromo(mv)) s += "成";
    else if (!p.promo[pc] && (inZone(p.turn, from) || inZone(p.turn, to)) && (nm & PROMOTABLE)) s += "不成";
  }
  s += "[" + maskStr(nm) + "]";
  return s;
}
export function maskStr(m: number): string {
  if (m === FULL) return "全";
  let s = "";
  for (let k = 0; k < 8; k++) if (m & (1 << k)) s += KIND_NAMES[k];
  return s;
}

/** sq が side の駒に攻撃されているか */
export function attackedBy(p: Position, sq: number, side: number): boolean {
  // 逆方向の探索：sq から各方向を見て side の駒がその方向の動きを持つか
  const nbOpp = NB[side ^ 1]; // side の駒の「前」は side^1 視点で逆方向。side 視点の方向 d の逆向きを、side^1 の同じ方向で辿る
  for (let d = 0; d < 10; d++) {
    let t = nbOpp[sq * 10 + d];
    if (t < 0) continue;
    let o = p.board[t];
    if (o >= 0) {
      if (p.owner[o] === side && (STEP[p.promo[o]][d] & p.mask[o])) return true;
      continue;
    }
    if (d >= 8) continue;
    for (;;) {
      t = nbOpp[t * 10 + d];
      if (t < 0) break;
      o = p.board[t];
      if (o >= 0) {
        if (p.owner[o] === side && (RAY[p.promo[o]][d] & p.mask[o])) return true;
        break;
      }
    }
  }
  return false;
}

