import {
  setVariant, NSQ, BW, BH,
  Position, NPIECE, K, P, bit, popcount8, singleKind, KIND_NAMES, PROMO_NAMES, FULL,
  mvPiece, mvTo, mvPromo, mvDrop, mvMask, moveToString, maskStr, setUchifu, setAutoPromo, HAND, PER,
} from "../engine/rules";
import { evaluate, newBreakdown, marginals, Breakdown, applyVariantWeights } from "../engine/eval";
import { scoreToString, WIN_BOUND } from "../engine/search";

declare const WORKER_SRC: string;
declare const VARIANT_NAME: string;
setVariant(VARIANT_NAME);
applyVariantWeights(VARIANT_NAME);
const MINI = VARIANT_NAME === "mini5";
const GAME_NAME = MINI ? "量子5五将棋" : "量子将棋";
const STORE_KEY = MINI ? "qshogi5.game" : "qshogi.game";
declare const TITLE_IMG: string;
declare const KOMA_IMGS: Record<string, string>;
declare const BANNERS: Record<string, string>;
/** 確定駒の画像（成駒は _ 付き、玉は逆向き側を「玉」に） */
const komaImg = (k: number, promo: number, rotated = false) => KOMA_IMGS[k === K ? (rotated ? "k2" : "k") : (promo ? "_" : "") + "krbgsnlp"[k]];

// ---------------- 状態 ----------------
type Mode = "com" | "pvp" | "watch";
interface Settings { mode: Mode; humanSide: number; level: number; detail: boolean; researchSec: number; qstyle?: string; uchifu?: boolean; }
const LEVELS = [
  { name: "やさしい", ms: 150, soft: 120 },
  { name: "ふつう", ms: 700, soft: 0 },
  { name: "つよい", ms: 2000, soft: 0, nn: true },
];
let settings: Settings = { mode: "com", humanSide: 0, level: 2, detail: false, researchSec: 30 };
const SETTINGS_VER = 3;
let hist: number[] = [];
let pos = Position.initial();
let evalHist: (number | null)[] = [null]; // 先手視点
let explanations: (string | null)[] = [null];
let selected: { piece: number } | null = null;
let changedLast = new Set<number>();
let thinking = false;
let searchId = 0;
let lastIter = "";
let endReason = "";
let lastFrom = -1; // 直前の手の移動元（打ちは -1）
let pendingAnim: { from: number; to: number; owner: number; capture: boolean; fromRect?: DOMRect } | null = null;

function store(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 無視 */ } }
function load<T>(key: string): T | null { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; } }

// ---------------- Worker ----------------
const WORKER_URL = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
let worker = new Worker(WORKER_URL);
/** 古い探索を確実に止める（同期探索のため terminate で作り直す） */
function restartWorker() { worker.terminate(); worker = new Worker(WORKER_URL); worker.onmessage = onWorkerMsg; }
let onDone: ((r: any) => void) | null = null;
function onWorkerMsg(e: MessageEvent) {
  const d = e.data;
  if (d.id !== searchId) return;
  if (d.type === "iter") {
    const i = d.info;
    lastIter = `深さ${i.depth} ${scoreToString(i.score)} ${Math.round(i.nodes / 1000)}kノード`;
    thinkText = `思考中…（${i.depth}手先まで読んでいます）`;
    const th = document.querySelector(".side.thinking .th");
    if (th) th.innerHTML = `<span class="dots"><i></i><i></i><i></i></span> ${thinkText}`;
  } else if (d.type === "done" && onDone) { const f = onDone; onDone = null; f(d.result); }
}
worker.onmessage = onWorkerMsg;

// ---------------- DOM ----------------
const $ = (id: string) => document.getElementById(id)!;
const boardEl = $("board"), handTop = $("handTop"), handBot = $("handBot"), info = $("info"), statusEl = $("status");
let flipped = false;
const cells: HTMLDivElement[] = [];
document.documentElement.style.setProperty("--cols", String(BW));
boardEl.style.gridTemplateColumns = `repeat(${BW}, minmax(0, 1fr))`;
boardEl.style.gridTemplateRows = `repeat(${BH}, minmax(0, 1fr))`;
// 星（9×9のみ）
{
  const st = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  st.setAttribute("id", "stars");
  st.setAttribute("viewBox", `0 0 ${BW * 10} ${BH * 10}`);
  if (BW === 9) st.innerHTML = [[3, 3], [3, 6], [6, 3], [6, 6]].map(([r, c]) => `<circle cx="${c * 10}" cy="${r * 10}" r="0.8" fill="#6b4a24"/>`).join("");
  boardEl.appendChild(st);
}
const KANJI_RANK = "一二三四五六七八九";
function drawLabels() {
  const f = $("lblF"), r = $("lblR");
  f.style.gridTemplateColumns = `repeat(${BW}, minmax(0, 1fr))`;
  r.style.gridTemplateRows = `repeat(${BH}, minmax(0, 1fr))`;
  f.innerHTML = Array.from({ length: BW }, (_, c) => `<span>${flipped ? c + 1 : BW - c}</span>`).join("");
  r.innerHTML = Array.from({ length: BH }, (_, i) => `<span>${KANJI_RANK[flipped ? BH - 1 - i : i]}</span>`).join("");
}
for (let i = 0; i < NSQ; i++) {
  const c = document.createElement("div");
  c.className = "cell";
  c.addEventListener("click", () => onCell(i));
  boardEl.appendChild(c);
  cells.push(c);
}
const sqName = (sq: number) => `${BW - (sq % BW)}${"一二三四五六七八九"[(sq / BW) | 0]}`;

function pieceLabel(i: number): { main: string; sub: string } {
  const m = pos.mask[i];
  const k = singleKind[m];
  if (k >= 0) {
    if (pos.promo[i]) return { main: PROMO_NAMES[k], sub: "" };
    if (k === K) return { main: pos.side0[i] === 0 ? "王" : "玉", sub: "" };
    return { main: KIND_NAMES[k], sub: "" };
  }
  const n = popcount8[m];
  return { main: pos.promo[i] ? "成?" : "?", sub: settings.detail ? kindsShort(m, pos.promo[i]) : String(n) };
}
function kindsShort(m: number, promo: number) {
  if (m === FULL) return "全8";
  let s = "";
  for (let k = 0; k < 8; k++) if (m & (1 << k)) s += promo ? PROMO_NAMES[k] || KIND_NAMES[k] : KIND_NAMES[k];
  return s;
}

function render() {
  flipped = settings.mode === "com" && settings.humanSide === 1;
  const legal = legalTargets();
  const last = hist.length ? mvTo(hist[hist.length - 1]) : -1;
  marginals(pos, 6);
  const bd = newBreakdown();
  if (pos.winner < 0) evaluate(pos, undefined, bd);
  for (let v = 0; v < NSQ; v++) {
    const sq = flipped ? NSQ - 1 - v : v;
    const c = cells[v];
    const i = pos.board[sq];
    c.className = "cell";
    if (sq === last) c.classList.add(pos.winner === 0 || pos.winner === 1 ? "kingcap" : "last");
    if (sq === lastFrom && hist.length) c.classList.add("from");
    if (legal.has(sq)) c.classList.add("legal");
    c.innerHTML = "";
    if (i >= 0) {
      const el = document.createElement("div");
      const own = pos.owner[i];
      const upside = flipped ? own === 0 : own === 1;
      el.className = "pc" + (upside ? " rev" : "") + (pos.promo[i] ? " promo" : "") + (popcount8[pos.mask[i]] > 1 ? " q" : "");
      if (selected && selected.piece === i) el.classList.add("sel");
      if (changedLast.has(i)) el.classList.add("chg");
      const kk = singleKind[pos.mask[i]];
      if (kk >= 0 && komaImg(kk, pos.promo[i], upside)) {
        el.classList.add("img");
        el.style.backgroundImage = `url(${komaImg(kk, pos.promo[i], upside)})`;
      } else {
        const { main, sub } = pieceLabel(i);
        el.innerHTML = `<span class="m">${main}</span>` + (sub ? `<span class="s">${sub}</span>` : "");
      }
      if ((pos.mask[i] & 1) && pos.mask[i] !== 1) {
        const dot = document.createElement("i");
        dot.className = "kd";
        el.appendChild(dot);
      }
      if (pos.side0[i] !== own) {
        el.classList.add("turned");
        const t = document.createElement("i");
        t.className = "org";
        t.textContent = pos.side0[i] === 0 ? "元▲" : "元△";
        el.appendChild(t);
      }
      c.appendChild(el);
    }
  }
  drawArrow(last);
  drawLabels();
  renderHand(handTop, flipped ? 0 : 1);
  renderHand(handBot, flipped ? 1 : 0);
  playMoveAnim();
  const kc = [pos.kingCandidates(0), pos.kingCandidates(1)];
  renderSides(kc);
  const turnTxt = pos.winner >= 0 ? (pos.winner === 2 ? "引き分け" : `${pos.winner === 0 ? "▲先手" : "△後手"}の勝ち`) : `${hist.length + 1}手目 ${pos.turn === 0 ? "▲先手" : "△後手"}番`;
  $("turn").textContent = turnTxt;
  drawGraph();
  if (!selected && !thinking) showDefaultInfo();
}

const arrowSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
arrowSvg.setAttribute("id", "arrow");
arrowSvg.setAttribute("viewBox", `0 0 ${BW * 10} ${BH * 10}`);
boardEl.appendChild(arrowSvg);
function drawArrow(to: number) {
  if (to < 0 || !hist.length) { arrowSvg.innerHTML = ""; return; }
  const pt = (sq: number) => { const v = flipped ? NSQ - 1 - sq : sq; return [(v % BW) * 10 + 5, ((v / BW) | 0) * 10 + 5]; };
  const [x2, y2] = pt(to);
  if (lastFrom < 0) { // 打ち：移動先に「打」マーク
    arrowSvg.innerHTML = `<circle cx="${x2}" cy="${y2}" r="4.6" fill="none" stroke="#1fa855" stroke-width="1" stroke-dasharray="2 1.2"/>`;
    return;
  }
  const [x1, y1] = pt(lastFrom);
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const ex = x2 - ux * 4.6, ey = y2 - uy * 4.6;
  arrowSvg.innerHTML = `<defs><marker id="ah" markerWidth="4" markerHeight="4" refX="2.2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="#1fa855"/></marker></defs>
  <line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="#1fa855" stroke-width="1.3" stroke-linecap="round" opacity=".8" marker-end="url(#ah)"/>`;
}

const reduceMotion = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } })();
function playMoveAnim() {
  const a = pendingAnim;
  pendingAnim = null;
  if (!a || reduceMotion) return;
  const cell = cells[flipped ? NSQ - 1 - a.to : a.to];
  const toEl = cell?.querySelector(".pc") as HTMLElement | null;
  if (!toEl || !(toEl as any).animate) return;
  const tr = toEl.getBoundingClientRect();
  let fr: DOMRect;
  if (a.from >= 0) {
    const fc = cells[flipped ? NSQ - 1 - a.from : a.from].getBoundingClientRect();
    fr = new DOMRect(fc.left + (fc.width - tr.width) / 2, fc.top + (fc.height - tr.height) / 2, tr.width, tr.height);
  } else if (a.fromRect) {
    const h = a.fromRect;
    fr = new DOMRect(h.left + (h.width - tr.width) / 2, h.top + (h.height - tr.height) / 2, tr.width, tr.height);
  } else {
    const handEl = (a.owner === 0) !== flipped ? handBot : handTop;
    const h = handEl.getBoundingClientRect();
    fr = new DOMRect(h.left + 40, h.top + h.height / 2 - tr.height / 2, tr.width, tr.height);
  }
  // 盤のマスに切り取られないよう、画面に浮かせた複製を動かす
  const ghost = toEl.cloneNode(true) as HTMLElement;
  Object.assign(ghost.style, { position: "fixed", left: tr.left + "px", top: tr.top + "px", width: tr.width + "px", height: tr.height + "px", margin: "0", zIndex: "50", pointerEvents: "none" });
  document.body.appendChild(ghost);
  toEl.style.visibility = "hidden";
  const dx = fr.left - tr.left, dy = fr.top - tr.top;
  const dist = Math.hypot(dx, dy);
  // 最近の将棋アプリに近い、ゆっくり滑らかな移動（持ち上げ→すべる→そっと置く）
  const dur = Math.max(360, Math.min(680, 300 + dist * 0.55));
  const rot = toEl.classList.contains("rev") ? " rotate(180deg)" : "";
  const s0 = a.from >= 0 ? 1 : 0.9;
  const lift = "drop-shadow(0 6px 5px rgba(0,0,0,.35))", rest = "drop-shadow(0 1px 1px rgba(0,0,0,.3))";
  const frames: Keyframe[] = [
    { transform: `translate(${dx}px, ${dy}px) scale(${s0})${rot}`, filter: rest, offset: 0 },
    { transform: `translate(${dx * 0.92}px, ${dy * 0.92}px) scale(1.07)${rot}`, filter: lift, offset: 0.12 },
    { transform: `translate(0px, 0px) scale(1.07)${rot}`, filter: lift, offset: 0.86 },
    { transform: `translate(0px, 0px) scale(1)${rot}`, filter: rest, offset: 1 },
  ];
  const anim = ghost.animate(frames, { duration: dur + (a.capture ? 60 : 0), easing: "cubic-bezier(.45,.05,.3,1)" });
  const done = () => { ghost.remove(); toEl.style.visibility = ""; };
  anim.onfinish = done; anim.oncancel = done;
}

function playerName(side: number): string {
  const mark = side === 0 ? "▲" : "△";
  if (settings.mode === "pvp") return mark + (side === 0 ? "先手" : "後手");
  const isCom = settings.mode === "watch" || side !== settings.humanSide;
  return mark + (isCom ? `COM ${LEVELS[settings.level].name}` : "あなた");
}
let thinkText = "";
function renderSides(kc: number[]) {
  const topOwner = flipped ? 0 : 1, botOwner = topOwner ^ 1;
  for (const [pre, owner] of [["Top", topOwner], ["Bot", botOwner]] as [string, number][]) {
    $("nm" + pre).textContent = playerName(owner);
    $("kc" + pre).innerHTML = `<i></i>${kc[owner]}`;
    $("kc" + pre).title = "王の可能性が残っている駒の数";
    const sideEl = $("side" + pre);
    const active = pos.winner < 0 && pos.turn === owner;
    sideEl.classList.toggle("active", active);
    sideEl.classList.toggle("thinking", thinking && active);
    $("th" + pre).innerHTML = thinking && active ? `<span class="dots"><i></i><i></i><i></i></span> ${thinkText || "思考中"}` : active && humanToMove() ? "あなたの番" : "";
  }
}

function handGroups(owner: number) {
  const g = new Map<string, { rep: number; n: number; mask: number; side0: number }>();
  for (let i = 0; i < NPIECE; i++) {
    if (pos.owner[i] !== owner || pos.sq[i] >= 0) continue;
    const key = pos.side0[i] + ":" + pos.mask[i];
    const e = g.get(key);
    if (e) e.n++; else g.set(key, { rep: i, n: 1, mask: pos.mask[i], side0: pos.side0[i] });
  }
  return [...g.values()].sort((a, b) => popcount8[a.mask] - popcount8[b.mask] || a.mask - b.mask);
}
function renderHand(el: HTMLElement, owner: number) {
  el.innerHTML = `<span class="hl">持駒</span>`;
  const gs = handGroups(owner);
  if (!gs.length) el.innerHTML += `<span class="none">なし</span>`;
  for (const g of gs) {
    const b = document.createElement("button");
    const top = el === handTop;
    const k = singleKind[g.mask];
    b.className = "hk" + (k >= 0 ? " img" : " q") + (top ? " rev" : "") + (selected && selected.piece === g.rep ? " sel" : "");
    b.setAttribute("aria-label", `${k >= 0 ? KIND_NAMES[k] : "未確定(" + kindsShort(g.mask, 0) + ")"}${g.n > 1 ? " " + g.n + "枚" : ""}`);
    const face = k >= 0 ? `<span class="pimg" style="background-image:url(${komaImg(k, 0, top)})"></span>` : `<span class="pimg"></span><span class="hf"><span class="m">?</span><span class="s">${settings.detail ? kindsShort(g.mask, 0) : popcount8[g.mask]}</span></span>`;
    b.innerHTML = face + (g.n > 1 ? `<i class="cnt">${g.n}</i>` : "") + (g.side0 !== owner ? `<i class="org">元${g.side0 === 0 ? "▲" : "△"}</i>` : "");
    b.dataset.key = g.side0 + ":" + g.mask;
    b.onclick = () => onHand(g.rep);
    el.appendChild(b);
  }
}

function humanToMove() {
  if (pos.winner >= 0 || thinking) return false;
  if (settings.mode === "pvp") return true;
  if (settings.mode === "watch") return false;
  return pos.turn === settings.humanSide;
}

function legalMovesOf(piece: number): number[] {
  const ms: number[] = [];
  pos.generate(ms);
  const out = ms.filter((m) => mvPiece(m) === piece);
  if (pos.sq[piece] < 0) {
    // 打ちは (初期陣営, 候補) でまとめられているので、代表駒と同じ組を探す
    return ms.filter((m) => mvDrop(m) && pos.side0[mvPiece(m)] === pos.side0[piece] && pos.mask[mvPiece(m)] === pos.mask[piece]);
  }
  return out;
}
function legalTargets(): Set<number> {
  if (!selected) return new Set();
  return new Set(legalMovesOf(selected.piece).map(mvTo));
}

function onCell(v: number) {
  const sq = flipped ? NSQ - 1 - v : v;
  const i = pos.board[sq];
  if (selected) {
    const ms = legalMovesOf(selected.piece).filter((m) => mvTo(m) === sq);
    if (ms.length && humanToMove()) {
      if (ms.length === 1) return doHumanMove(ms[0]);
      return askPromotion(ms);
    }
    if (!ms.length && humanToMove() && pos.board[sq] < 0 && pos.sq[selected.piece] === HAND && pos.mask[selected.piece] === bit(P) && settings.uchifu !== false) {
      setUchifu(false);
      const loose = pos.generate([]).some((m) => mvDrop(m) && mvTo(m) === sq && mvPiece(m) === selected!.piece);
      setUchifu(true);
      if (loose) { setStatus("打ち歩詰めのため、ここには打てません"); return; }
    }
  }
  if (i >= 0 && !(selected && selected.piece === i)) { selected = { piece: i }; showPieceInfo(i); }
  else { selected = null; showLastExplanation(); } // 空きマス・同じ駒の再タップで解除
  render();
}
/** 盤や持ち駒以外の何もない所をタップしたら選択を解除 */
document.addEventListener("click", (e) => {
  if (!selected) return;
  const t = e.target as HTMLElement;
  if (!t.isConnected) return; // 盤の再描画で消えた要素（＝盤上をタップした）
  if (t.closest(".cell, #board, button, #promo, #modal, select, textarea")) return;
  selected = null; showLastExplanation(); render();
});
function onHand(rep: number) {
  selected = selected && selected.piece === rep ? null : { piece: rep };
  if (selected) showPieceInfo(rep); else showLastExplanation();
  render();
}

function askPromotion(ms: number[]) {
  const box = $("promo");
  box.innerHTML = "<p>成りますか？</p>";
  for (const m of ms.sort((a, b) => mvPromo(b) - mvPromo(a))) {
    const b = document.createElement("button");
    b.innerHTML = `${mvPromo(m) ? "成る" : "成らない"}<br><small>候補: ${maskStr(mvMask(m))}</small>`;
    b.onclick = () => { box.classList.remove("show"); doHumanMove(m); };
    box.appendChild(b);
  }
  const c = document.createElement("button");
  c.textContent = "やめる"; c.className = "ghost";
  c.onclick = () => box.classList.remove("show");
  box.appendChild(c);
  box.classList.add("show");
}

// ---------------- 着手 ----------------
interface MoveReport { capId: number; text: string; changed: Set<number>; kcBefore: number[]; kcAfter: number[]; capturedMask: number; }
function applyMove(m: number): MoveReport {
  const before = Array.from(pos.mask);
  const kcBefore = [pos.kingCandidates(0), pos.kingCandidates(1)];
  const cap = pos.board[mvTo(m)];
  const capturedMask = cap >= 0 ? pos.mask[cap] : 0;
  const text = moveToString(pos, m);
  const moverSide = pos.turn;
  lastFrom = mvDrop(m) ? -1 : pos.sq[mvPiece(m)];
  let fromRect: DOMRect | undefined;
  if (lastFrom < 0) {
    const pc = mvPiece(m);
    const hb = document.querySelector(`button.hk[data-key="${pos.side0[pc]}:${pos.mask[pc]}"]`) as HTMLElement | null;
    const owned = hb && ((moverSide === 0) !== flipped ? handBot : handTop).contains(hb);
    if (hb && owned) fromRect = hb.getBoundingClientRect();
  }
  pendingAnim = { from: lastFrom, to: mvTo(m), owner: moverSide, capture: cap >= 0, fromRect };
  pos.make(m);
  endReason = pos.winner === moverSide ? "king" : "";
  hist.push(m);
  const changed = new Set<number>();
  for (let i = 0; i < NPIECE; i++) if (pos.mask[i] !== before[i]) changed.add(i);
  changed.add(mvPiece(m));
  changedLast = changed;
  if (pos.winner < 0 && pos.repetitionCount() >= 4) { pos.winner = 2; endReason = "rep"; }
  const ms: number[] = [];
  if (pos.winner < 0 && pos.generate(ms).length === 0) { pos.winner = pos.turn ^ 1; endReason = "nomove"; }
  if (pos.winner < 0 && pos.confirmedKingMated()) { pos.winner = pos.turn ^ 1; endReason = "mate"; }
  return { capId: cap, text, changed, kcBefore, kcAfter: [pos.kingCandidates(0), pos.kingCandidates(1)], capturedMask };
}

function describeChanges(rep: MoveReport, mover: number, beforeMasks: number[]): string[] {
  const out: string[] = [];
  const opp = mover ^ 1;
  if (rep.capturedMask) out.push(`駒取り（取った駒の候補: ${maskStr(rep.capturedMask)}）`);
  if (rep.kcAfter[opp] !== rep.kcBefore[opp]) out.push(`相手の王候補 ${rep.kcBefore[opp]}→${rep.kcAfter[opp]}`);
  if (rep.kcAfter[mover] !== rep.kcBefore[mover]) out.push(`自軍の王候補 ${rep.kcBefore[mover]}→${rep.kcAfter[mover]}`);
  // 連鎖収束：消えた駒種ごとにまとめて表示
  const mp = mvPiece(hist[hist.length - 1]);
  const groups = new Map<number, string[]>();
  for (const i of rep.changed) {
    if (i === mp || i === rep.capId) continue;
    const removed = beforeMasks[i] & ~pos.mask[i];
    const where = pos.sq[i] >= 0 ? sqName(pos.sq[i]) : "持駒";
    const arr = groups.get(removed) ?? [];
    arr.push(where + (singleKind[pos.mask[i]] >= 0 ? `→${KIND_NAMES[singleKind[pos.mask[i]]]}確定` : ""));
    groups.set(removed, arr);
  }
  for (const [removed, arr] of groups) {
    const conf = arr.filter((x) => x.includes("確定"));
    out.push(`連鎖収束: ${arr.length}枚から「${maskStr(removed)}」が消滅${conf.length ? `（${conf.slice(0, 3).join("、")}${conf.length > 3 ? "…" : ""}）` : ""}`);
  }
  if (pos.side0[mp] !== pos.owner[mp]) out.unshift(`動かした駒は元${pos.side0[mp] === 0 ? "▲先手" : "△後手"}の駒（枚数制約は${pos.side0[mp] === 0 ? "先手" : "後手"}陣営に属します）`);
  // 収束による二歩の検出（ルール上は可）
  const nifu: string[] = [];
  for (let side = 0; side < 2; side++) {
    const files = new Map<number, number>();
    const filesBefore = new Map<number, number>();
    for (let i = 0; i < NPIECE; i++) {
      if (pos.owner[i] !== side || pos.sq[i] < 0 || pos.promo[i]) continue;
      if (pos.mask[i] === bit(P)) files.set(pos.sq[i] % BW, (files.get(pos.sq[i] % BW) ?? 0) + 1);
      if (beforeMasks[i] === bit(P) && i !== mp) filesBefore.set(pos.sq[i] % BW, (filesBefore.get(pos.sq[i] % BW) ?? 0) + 1);
    }
    const fs = [...files].filter(([f, n]) => n >= 2 && (filesBefore.get(f) ?? 0) < n).map(([f]) => `${BW - f}筋`);
    if (fs.length) nifu.push(`${side === 0 ? "▲" : "△"}の${fs.join("・")}`);
  }
  const nifuHtml = !nifu.length ? "" : (`<span class="nifu">二歩になりました（${nifu.join("、")}）。量子将棋では、候補の収束で歩が確定して生まれた二歩は反則ではありません。禁止されるのは、歩に確定した持ち駒を同じ筋に打つことだけです。</span>`);
  const mBefore = beforeMasks[mp], mAfter = pos.mask[mp];
  if (mBefore !== mAfter) out.unshift(`動かした駒の候補 ${maskStr(mBefore)}→${maskStr(mAfter)}`);
  if (nifuHtml) out.unshift(nifuHtml); // 目立つように先頭へ
  return out;
}

function doHumanMove(m: number) {
  const mover = pos.turn;
  const beforeMasks = Array.from(pos.mask);
  const rep = applyMove(m);
  selected = null;
  const lines = describeChanges(rep, mover, beforeMasks);
  explanations.push(`<b>${rep.text}</b>${lines.length ? "<br>" + lines.join("<br>") : ""}`);
  evalHist.push(staticSente());
  afterMove();
}

function staticSente(): number | null {
  if (pos.winner >= 0) return pos.winner === 0 ? 3000 : pos.winner === 1 ? -3000 : 0;
  const e = evaluate(pos);
  return pos.turn === 0 ? e : -e;
}

function afterMove() {
  saveGame();
  render();
  if (pos.winner >= 0) { setStatus(pos.winner === 2 ? "千日手で引き分けです" : `${pos.winner === 0 ? "▲先手" : "△後手"}の勝ち`); showLastExplanation(); showEnd(); return; }
  maybeCom();
  if (!thinking) { setStatus(humanToMove() ? "あなたの番です" : ""); showLastExplanation(); }
}

function showEnd() {
  const box = $("endBox");
  if (pos.winner < 0) { box.classList.remove("show"); return; }
  const n = hist.length;
  const side = (w: number) => (w === 0 ? "▲先手" : "△後手");
  let title = "", sub = "";
  box.classList.remove("win");
  if (pos.winner === 2) { title = "引き分け"; sub = `千日手（同一局面4回）／${n}手`; }
  else {
    if (settings.mode === "com") {
      const humanWin = pos.winner === settings.humanSide;
      title = humanWin ? "あなたの勝ち！" : "COMの勝ち";
      if (humanWin) box.classList.add("win");
    } else title = `${side(pos.winner)}の勝ち`;
    const last = hist[n - 1];
    const to = last !== undefined ? mvTo(last) : -1;
    if (endReason === "king" && to >= 0) {
      sub = `${side(pos.winner)}が${sqName(to)}で${side(pos.winner ^ 1)}の王を取りました／${n}手`;
    } else if (endReason === "resign") {
      sub = `${side(pos.winner ^ 1)}が投了しました／${n}手`;
    } else if (endReason === "mate") {
      sub = `詰み：${side(pos.winner ^ 1)}の王（確定）はどう逃げても取られます／${n}手`;
    } else sub = `${side(pos.winner ^ 1)}に指せる手がありません／${n}手`;
  }
  const lose = settings.mode === "com" && pos.winner !== 2 && pos.winner !== settings.humanSide;
  $("endBanner").style.backgroundImage = `url(${BANNERS[pos.winner === 2 ? "draw" : lose ? "lose" : "win"]})`;
  $("endTitle").textContent = title;
  $("endSub").textContent = sub;
  box.classList.add("show");
  if (!endEmitted) { endEmitted = true; emitGameEvent("qshogi:end", { result: pos.winner === 2 ? "draw" : settings.mode !== "com" ? "finish" : pos.winner === settings.humanSide ? "win" : "lose", reason: endReason || "king", plies: hist.length }); }
}
let endEmitted = false;
$("endClose").onclick = () => $("endBox").classList.remove("show");
$("endNew").onclick = () => { $("endBox").classList.remove("show"); newGame(); };

function startThinking(ms: number) {
  void ms;
  thinkText = "思考中";
  renderSides([pos.kingCandidates(0), pos.kingCandidates(1)]);
}
function stopThinking() { thinkText = ""; renderSides([pos.kingCandidates(0), pos.kingCandidates(1)]); }

function maybeCom() {
  if (pos.winner >= 0) return;
  const comTurn = settings.mode === "watch" || (settings.mode === "com" && pos.turn !== settings.humanSide);
  if (!comTurn) return;
  thinking = true;
  const lv = LEVELS[settings.level];
  const ms = lv.ms;
  const id = ++searchId;
  setStatus("COM思考中…");
  startThinking(ms);
  const rootBd = newBreakdown();
  evaluate(pos, undefined, rootBd);
  const mover = pos.turn;
  const t0 = Date.now();
  onDone = (r) => {
    if (id !== searchId) return;
    const wait = Math.max(0, (settings.mode === "watch" ? 700 : 650) - (Date.now() - t0)); // 直前の移動モーションが終わってから指す
    setTimeout(() => {
      if (id !== searchId) return;
      thinking = false;
      stopThinking();
      const beforeMasks = Array.from(pos.mask);
      const pvText = pvToText(r.pv);
      const rep = applyMove(r.best);
      const afterBd = newBreakdown();
      if (pos.winner < 0) evaluate(pos, undefined, afterBd);
      explanations.push(buildExplanation(r, rep, mover, beforeMasks, rootBd, afterBd, pvText));
      const sc = Math.max(-3000, Math.min(3000, r.score));
      evalHist.push(mover === 0 ? sc : -sc);
      afterMove();
    }, wait);
  };
  worker.postMessage({ id, moves: hist, timeMs: ms, soft: lv.soft, uchifu: settings.uchifu !== false, nn: !!(lv as any).nn });
}

function pvToText(pv: number[]): string {
  const q = Position.initial();
  for (const m of hist) q.make(m);
  const out: string[] = [];
  for (const m of pv.slice(0, 5)) {
    const ms: number[] = [];
    q.generate(ms);
    if (!ms.includes(m)) break;
    out.push(moveToString(q, m).replace(/\[.*\]/, ""));
    q.make(m);
  }
  return out.join(" ");
}

const BD_LABELS: [keyof Breakdown, string][] = [
  ["material", "駒得"], ["hand", "持ち駒価値"], ["uncertainty", "未確定度"], ["mobility", "駒の活動性"],
  ["kingSafety", "自玉の安全性"], ["kingThreat", "相手王への脅威"],
];

function buildExplanation(r: any, rep: MoveReport, mover: number, beforeMasks: number[], b0: Breakdown, b1: Breakdown, pvText: string): string {
  const lines = describeChanges(rep, mover, beforeMasks);
  // 静的評価の変化（COM視点）。着手後は手番が相手なので符号を反転して比較
  const deltas: { k: string; d: number }[] = [];
  if (pos.winner < 0) {
    const map: Record<string, [string, number]> = {};
    for (const [key, label] of BD_LABELS) {
      let after = b1[key] as number;
      if (key === "kingSafety") after = -(b1.kingThreat as number) / 1.1;
      else if (key === "kingThreat") after = -(b1.kingSafety as number) * 1.1;
      else after = -after;
      map[key] = [label, Math.round(after - (b0[key] as number))];
    }
    for (const key of Object.keys(map)) deltas.push({ k: map[key][0], d: map[key][1] });
    deltas.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  }
  const plus = deltas.filter((x) => x.d > 15).slice(0, 2).map((x) => x.k);
  const minus = deltas.filter((x) => x.d < -15).slice(0, 1).map((x) => x.k);
  let why = "";
  if (Math.abs(r.score) > WIN_BOUND) why = r.score > 0 ? "王を取る手順を読み切りました。" : "どの手でも王を取られる手順が見えています。最も長く粘れる手を選びました。";
  else if (plus.length) why = `「${plus.join("」「")}」が良くなる手です${minus.length ? `（「${minus[0]}」は少し悪くなります）` : ""}。`;
  else if (minus.length) why = `この手だけ見ると「${minus[0]}」が下がりますが、先まで読んで良いと判断しました。`;
  const score = Math.abs(r.score) > WIN_BOUND ? scoreToString(r.score) : `${r.score > 0 ? "+" : ""}${r.score}`;
  const tbl = deltas.map((x) => `<span>${x.k} ${x.d > 0 ? "+" : ""}${x.d}</span>`).join("");
  return `<b>COM: ${rep.text}</b>${lines.length ? "<br>" + lines.join("<br>") : ""}` +
    `<br>${why}` +
    `<div class="pv">探索: 深さ${r.completedDepth} 評価${score} ／読み筋 ${pvText || "-"}</div>` +
    (tbl ? `<div class="bd">静的評価の変化（COM視点）${tbl}</div>` : "");
}

// ---------------- 情報表示 ----------------
function setStatus(s: string) { statusEl.textContent = s; }
function showDefaultInfo() { showLastExplanation(); }
function showLastExplanation() {
  const e = explanations[explanations.length - 1];
  info.innerHTML = e ?? `<b>${GAME_NAME}</b> 駒は動かすまで種類が決まりません。駒をタップすると候補と動ける先が表示されます。`;
}
function showPieceInfo(i: number) {
  const m = pos.mask[i];
  const parts: string[] = [];
  for (let k = 0; k < 8; k++) if (m & (1 << k)) parts.push(pos.promo[i] && PROMO_NAMES[k] ? PROMO_NAMES[k] : KIND_NAMES[k]);
  const where = pos.sq[i] >= 0 ? sqName(pos.sq[i]) : "持駒";
  const own = pos.owner[i] === 0 ? "▲" : "△";
  const org = pos.side0[i] !== pos.owner[i] ? `（元は${pos.side0[i] === 0 ? "▲" : "△"}の駒。枚数制約は元の陣営に属します）` : "";
  const n = legalMovesOf(i).length;
  const rot = pos.owner[i] !== (flipped ? 1 : 0);
  const chips: string[] = [];
  for (let k = 0; k < 8; k++) if (m & (1 << k)) chips.push(`<span class="chip"><i style="background-image:url(${komaImg(k, pos.promo[i] && PROMO_NAMES[k] ? 1 : 0, rot)})"></i><em>${pos.promo[i] && PROMO_NAMES[k] ? PROMO_NAMES[k] : KIND_NAMES[k]}</em></span>`);
  info.innerHTML = `<div class="ph"><b>${own}${where}の駒</b><span>候補${popcount8[m]}種・合法手 ${n} 通り</span></div><div class="chips">${chips.join("")}</div>${org ? `<small>${org}</small>` : ""}`;
}

// ---------------- 評価値グラフ ----------------
function drawGraph() {
  const cv = $("graph") as HTMLCanvasElement;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  const dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext("2d")!;
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = "rgba(128,128,128,.4)"; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  const pts = evalHist.map((v, i) => [i, v] as const).filter(([, v]) => v !== null) as [number, number][];
  if (pts.length < 2) return;
  const n = Math.max(20, evalHist.length);
  const y = (v: number) => h / 2 - (Math.tanh(v / 1200) * h) / 2.1;
  g.strokeStyle = "#c0392b"; g.lineWidth = 1.5; g.beginPath();
  pts.forEach(([i, v], j) => { const x = (i / (n - 1)) * w; j ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); });
  g.stroke();
}

// ---------------- 保存・読込・待った ----------------
function saveGame() { store(STORE_KEY, { v: 1, sv: SETTINGS_VER, hist, settings, evalHist, explanations, resigned: endReason === "resign" ? pos.winner : -1 }); }
function resetTo(moves: number[]) {
  pos = Position.initial();
  hist = [];
  lastFrom = -1;
  evalHist = [null]; explanations = [null];
  changedLast = new Set();
  setAutoPromo(false); // 以前の版で指した「不成」を含む棋譜も復元できるように
  try {
    for (const m of moves) {
      const ms: number[] = [];
      pos.generate(ms);
      if (!ms.includes(m)) throw new Error("不正な棋譜です");
      applyMove(m);
      evalHist.push(null); explanations.push(null);
    }
  } finally { setAutoPromo(true); }
  pendingAnim = null;
}
function clearAnim() { pendingAnim = null; }
/** 外部（アクセス集計など）向けの通知。ゲーム内容は含めない */
function emitGameEvent(name: string, detail: Record<string, string | number> = {}) { try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch { /* 無視 */ } }
function newGame() {
  $("endBox").classList.remove("show");
  stopThinking();
  restartWorker();
  searchId++; thinking = false; selected = null;
  endEmitted = false;
  resetTo([]);
  emitGameEvent("qshogi:start", { mode: settings.mode, level: settings.level });
  saveGame(); render();
  setStatus(humanToMove() ? "あなたの番です" : "");
  maybeCom();
}
function undo() {
  if (!hist.length) return;
  $("endBox").classList.remove("show");
  stopThinking();
  restartWorker();
  searchId++; thinking = false; selected = null;
  let n = 1;
  if (settings.mode === "com") {
    n = pos.turn === settings.humanSide ? 2 : 1;
    if (pos.winner >= 0 && pos.turn !== settings.humanSide) n = 1;
  }
  n = Math.min(n, hist.length);
  const keepE = evalHist.slice(0, hist.length + 1 - n), keepX = explanations.slice(0, hist.length + 1 - n);
  resetTo(hist.slice(0, hist.length - n));
  evalHist = keepE; explanations = keepX;
  saveGame(); render();
  setStatus("待ったしました");
  if (settings.mode === "com" && pos.turn !== settings.humanSide) maybeCom();
}

const APP_VERSION = "0.5";
const plain = (h: string | null) => (h ?? "").replace(/<br>/g, " / ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
function debugLog(): string {
  const L: string[] = [];
  L.push(`# ${GAME_NAME} デバッグログ v${APP_VERSION}`);
  L.push(`日時: ${new Date().toLocaleString("ja-JP")} / 手数: ${hist.length} / 手番: ${pos.turn === 0 ? "▲" : "△"} / 勝者: ${pos.winner}`);
  L.push(`設定: ${JSON.stringify(settings)}`);
  L.push(`UA: ${navigator.userAgent}`);
  L.push(`棋譜JSON: ${JSON.stringify({ format: "qshogi-kifu-v1", moves: hist })}`);
  L.push("## 棋譜（[ ]は着手後の候補、{元▲/元△}は取って打った駒）");
  const q = Position.initial();
  hist.forEach((m, i) => {
    const pc = mvPiece(m);
    const org = q.side0[pc] !== q.owner[pc] ? `{元${q.side0[pc] === 0 ? "▲" : "△"}}` : "";
    const line = `${i + 1} ${moveToString(q, m)}${org} id=${pc}`;
    q.make(m);
    const ex = plain(explanations[i + 1]);
    L.push(line + (ex ? `  // ${ex}` : ""));
  });
  L.push("## 現局面の全駒（id 初期陣営 所有者 位置 成 候補）");
  for (let i = 0; i < NPIECE; i++) {
    const where = pos.sq[i] >= 0 ? sqName(pos.sq[i]) : "持駒";
    L.push(`${i} ${pos.side0[i] === 0 ? "▲" : "△"}陣営 ${pos.owner[i] === 0 ? "▲" : "△"}所有 ${where} ${pos.promo[i] ? "成" : "-"} ${maskStr(pos.mask[i])}`);
  }
  for (let s2 = 0; s2 < 2; s2++) {
    const cnt: Record<string, number> = {};
    for (let i = s2 * PER; i < s2 * PER + PER; i++) { const k = singleKind[pos.mask[i]]; if (k >= 0) cnt[KIND_NAMES[k]] = (cnt[KIND_NAMES[k]] ?? 0) + 1; }
    L.push(`${s2 === 0 ? "▲" : "△"}陣営の確定駒: ${JSON.stringify(cnt)} / 王候補 ${pos.kingCandidates(s2)}`);
  }
  return L.join("\n");
}
function openLog() {
  openModal(`<h3>デバッグログ</h3><p style="margin:4px 0">下の「コピー」でクリップボードへ。そのまま貼り付けて送ってください。</p>
  <div class="row"><button id="logCopy">コピー</button></div>
  <textarea id="logText" rows="14" readonly></textarea>`);
  const t = $("logText") as HTMLTextAreaElement;
  t.value = debugLog();
  $("logCopy").onclick = async () => {
    try { await navigator.clipboard.writeText(t.value); $("logCopy").textContent = "コピーしました"; }
    catch { t.focus(); t.select(); try { document.execCommand("copy"); $("logCopy").textContent = "コピーしました"; } catch { $("logCopy").textContent = "選択済み：長押しでコピー"; } }
  };
}

function kifuText(): string {
  const q = Position.initial();
  const lines: string[] = [];
  hist.forEach((m, i) => { lines.push(`${i + 1} ${moveToString(q, m)}`); q.make(m); });
  return lines.join("\n");
}

// ---------------- モーダル ----------------
function openModal(html: string) { $("modalBody").innerHTML = html; $("modal").classList.add("show"); }
$("modalClose").onclick = () => $("modal").classList.remove("show");

function applyRules() { setUchifu(settings.uchifu !== false); }
function applyQ() { document.body.classList.toggle("qB", (settings.qstyle || "B") === "B"); }
function openMenu() {
  const lvOpts = LEVELS.map((l, i) => `<option value="${i}" ${i === settings.level ? "selected" : ""}>${l.name}</option>`).join("");
  openModal(`${MINI ? "" : `<img class="hero" src="${TITLE_IMG}" alt="量子将棋">`}
  <h3>対局設定</h3>
  <label>モード <select id="mMode"><option value="com">あなた（先手）対 COM</option><option value="pvp">人間 対 人間</option><option value="watch">COM 対 COM 観戦</option></select></label>
  <label>COMの強さ <select id="mLv">${lvOpts}</select></label>
  <div class="row"><button id="mStart">新しく対局</button><button id="mApply" class="ghost">設定だけ変更</button></div>
  <div class="row"><button id="mRules" class="ghost">ルール</button></div>
  <h3>記録</h3>
  <div class="row"><button id="mExport" class="ghost">棋譜をコピー</button><button id="mLog" class="ghost">デバッグログ</button></div>
  <textarea id="mText" rows="3" placeholder="棋譜" style="display:none"></textarea>
  `);
  ($("mMode") as HTMLSelectElement).value = settings.mode;
  const read = () => {
    settings.mode = ($("mMode") as HTMLSelectElement).value as Mode;
    settings.level = Number(($("mLv") as HTMLSelectElement).value);
  };
  $("mStart").onclick = () => { read(); $("modal").classList.remove("show"); newGame(); };
  $("mApply").onclick = () => { read(); $("modal").classList.remove("show"); saveGame(); render(); if (!thinking) maybeCom(); };
  $("mLog").onclick = () => openLog();
  $("mRules").onclick = () => openRules();
  $("mExport").onclick = () => {
    const t = $("mText") as HTMLTextAreaElement;
    t.style.display = "block";
    t.value = JSON.stringify({ format: "qshogi-kifu-v1", moves: hist }) + "\n\n" + kifuText();
    t.select();
    try { navigator.clipboard?.writeText(t.value); setStatus("棋譜をコピーしました"); } catch { /* 無視 */ }
  };
}

function openRules() {
  openModal(`${MINI ? "" : `<img class="hero" src="${TITLE_IMG}" alt="量子将棋">`}
${MINI ? `  <h3>量子5五将棋のルール（入門版）</h3>
  <p style="margin:4px 0">量子将棋（9×9）を小さくした入門版です。収束のしくみを少ない駒で体験できます。</p>
  <ul>
  <li>5×5・各6枚。駒は王・飛・角・金・銀・歩が<b>1枚ずつ</b>。<b>どの駒も最初は6種類すべての可能性</b>を持っています。</li>
  <li>駒を動かすと、<b>その動きができない駒種の可能性が消えます</b>。例：横に2マス→飛車に確定。斜めに1マス→王・角・金・銀のどれか（金は斜め前のみ）。</li>
  <li>各駒種は1枚ずつなので、<b>1枚が確定すると、同じ陣営の他の駒からその駒種が消えます</b>（オレンジ枠で表示）。</li>
  <li>駒を取ると、取られた駒から<b>王の可能性が消えます</b>。取った駒は候補を残したまま持ち駒になります。</li>
  <li><b>王に確定した駒を取れば勝ち</b>。王手放置もできます。</li>
  <li>敵陣は<b>いちばん奥の1段</b>。成ると金・王の可能性が消えます。成らずに最奥段へ入る・打つと歩の可能性が消えます。</li>
  <li>確定二歩禁：歩に確定した自駒がある筋に、歩に確定した持ち駒は打てません。千日手は同一局面4回で引き分け（暫定）。</li>
  <li>歩・角・飛は成れるときに自動で成ります。銀・桂・香（またはそれらを候補に含む未確定の駒）は、成るか成らないかを選べます。</li>
  <li>打ち歩詰め禁止：相手の王が1枚に確定しているとき、その正面に歩に確定した持ち駒を打ち、相手がどう応じても王を取られる形になる手は打てません。</li>
  </ul>
` : `  <h3>量子将棋のルール（将棋ったー方式）</h3>
  <ul>
  <li>9×9・各20枚。<b>どの駒も最初は8種類（王飛角金銀桂香歩）すべての可能性</b>を持っています。</li>
  <li>駒を動かすと、<b>その動きができない駒種の可能性が消えます</b>。例：1マス前→角・桂が消える／横に2マス→飛車に確定。</li>
  <li>各陣営の枚数は通常の将棋と同じ（王1・飛1・角1・金2・銀2・桂2・香2・歩9）。この制約から、<b>動かしていない駒の候補も連鎖的に絞られます</b>（オレンジ枠で表示）。</li>
  <li>駒を取ると、取られた駒から<b>王の可能性が消えます</b>。取った駒は候補を残したまま持ち駒になります。</li>
  <li><b>王に確定した駒を取れば勝ち</b>。王手放置もできます（王手の概念はありません）。</li>
  <li>成ると金・王の可能性が消えます。不成で最奥段に入ると歩・香・桂、2段目に入ると桂が消えます（打つ場合も同じ）。</li>
  <li>確定二歩禁：歩に確定した自駒がある筋に、歩に確定した持ち駒は打てません。収束の結果の二歩は可。</li>
  <li>歩・角・飛は成れるときに自動で成ります。銀・桂・香（またはそれらを候補に含む未確定の駒）は、成るか成らないかを選べます。</li>
  <li>打ち歩詰め禁止：相手の王が1枚に確定しているとき、その正面に歩に確定した持ち駒を打ち、相手がどう応じても王を取られる形になる手は打てません。</li>
  <li>千日手は資料に記載がないため、本作では同一局面4回で引き分けとしています（暫定）。</li>
  </ul>
`}  <h3>画面の見かた</h3>
  <ul>
  <li><b>?</b> と数字：未確定の駒と候補数。駒をタップすると候補の駒種と動ける先を表示。</li>
  <li>王冠＋？マーク：まだ王の可能性がある駒。相手の王冠を減らし、最後の1枚（王に確定した駒）を取れば勝ち。</li>
  <li>オレンジ枠：直前の手で候補が変化した駒（遠くの連鎖収束も含む）。</li>
  <li>未確定の駒をタップすると、残っている候補の駒種と動ける先が表示されます。</li>
  <li>「元▲」「元△」の付いた駒：取って打った駒。枚数制約は元の陣営に属するので、例えば後手が「後手陣営の飛」と「先手陣営の飛」の2枚を持つこともあります。</li>
  </ul>`);
}

$("btnMenu").onclick = openMenu;
$("btnResign").onclick = () => {
  if (pos.winner >= 0 || settings.mode === "watch" || !hist.length) { setStatus(pos.winner >= 0 ? "対局は終わっています" : "まだ投了できません"); return; }
  openModal(`<h3>投了しますか？</h3><p style="margin:4px 0 8px">負けを認めて対局を終えます。</p>
  <div class="row"><button id="rsYes">投了する</button><button id="rsNo" class="ghost">続ける</button></div>`);
  $("rsYes").onclick = () => {
    $("modal").classList.remove("show");
    const loser = settings.mode === "com" ? settings.humanSide : pos.turn;
    if (thinking) { stopThinking(); restartWorker(); searchId++; thinking = false; }
    pos.winner = loser ^ 1; endReason = "resign"; selected = null;
    saveGame(); render(); setStatus(`${loser === 0 ? "▲先手" : "△後手"}が投了しました`); showEnd();
  };
  $("rsNo").onclick = () => $("modal").classList.remove("show");
};
$("btnNew").onclick = () => {
  if (!hist.length || pos.winner >= 0) { newGame(); return; }
  openModal(`<h3>新しく対局しますか？</h3><p style="margin:4px 0 8px">いまの対局は終わりになります。</p>
  <div class="row"><button id="cfYes">新規対局</button><button id="cfNo" class="ghost">続ける</button></div>`);
  $("cfYes").onclick = () => { $("modal").classList.remove("show"); newGame(); };
  $("cfNo").onclick = () => $("modal").classList.remove("show");
};
// ---------------- レイアウト ----------------
function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  const fixed = $("top").offsetHeight + $("sideTop").offsetHeight + $("sideBot").offsetHeight + $("bottom").offsetHeight + $("status").offsetHeight + 64 + 16 + 30;
  const size = Math.max(200, Math.min(W - 6 - 16, H - fixed, 540));
  document.documentElement.style.setProperty("--board", `${Math.floor(size / BW) * BW}px`);
  // 盤サイズで持ち駒欄などの高さが変わるので、はみ出した分だけ縮めて測り直す
  for (let k = 0; k < 4; k++) {
    const over = $("bottom").getBoundingClientRect().bottom - (H - 4);
    if (over <= 0) break;
    const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--board"));
    const nb = Math.max(200, cur - over - 1);
    document.documentElement.style.setProperty("--board", `${Math.floor(nb / BW) * BW}px`);
  }
  drawGraph();
}
window.addEventListener("resize", () => layout());

// ---------------- 起動 ----------------
const saved = load<any>(STORE_KEY);
if (saved && saved.v === 1) {
  settings = { ...settings, ...saved.settings };
  if ((saved.sv ?? 1) < 3) settings.level = settings.level >= 3 ? 2 : settings.level >= 1 ? 1 : 0; // 3段階化
  settings.level = Math.max(0, Math.min(2, settings.level | 0));
  settings.humanSide = 0; settings.detail = false; settings.qstyle = "B"; settings.uchifu = true;
  applyRules();
  try {
    resetTo(saved.hist);
    if (saved.evalHist?.length === hist.length + 1) evalHist = saved.evalHist;
    if (saved.explanations?.length === hist.length + 1) explanations = saved.explanations;
    if (saved.resigned >= 0 && pos.winner < 0) { pos.winner = saved.resigned; endReason = "resign"; }
  } catch { resetTo([]); }
}
applyQ(); applyRules();
layout();
render();
setStatus(humanToMove() ? "あなたの番です" : "");
if (pos.winner >= 0) { endEmitted = true; showEnd(); } // 再読み込みでは終局通知を出し直さない
maybeCom();
void P; void bit;
