// 比較用 MCTS（UCT）。プレイアウトは「王取り > 駒取り（確率的） > ランダム」の軽量方策で打ち切り、評価関数で勝率化する。
import { Position, mvTo, bit, K } from "./rules";
import { evaluate, Weights, DEFAULT_WEIGHTS } from "./eval";

interface Node { move: number; parent: Node | null; children: Node[] | null; untried: number[] | null; n: number; w: number; }

export interface MctsOptions { timeMs?: number; nodeLimit?: number; playoutDepth?: number; c?: number; weights?: Weights; }

export function mctsSearch(root: Position, opt: MctsOptions = {}, rng: () => number = Math.random) {
  const deadline = Date.now() + (opt.timeMs ?? 1000);
  const limit = opt.nodeLimit ?? Infinity;
  const pd = opt.playoutDepth ?? 12;
  const c = opt.c ?? 1.2;
  const w = opt.weights ?? DEFAULT_WEIGHTS;
  const p = root;
  const rootNode: Node = { move: 0, parent: null, children: null, untried: null, n: 0, w: 0 };
  const ms: number[] = [];
  let iters = 0, nodes = 0;
  // 即勝ち
  p.generate(ms);
  for (const m of ms) { const v = p.board[mvTo(m)]; if (v >= 0 && p.mask[v] === bit(K)) return { best: m, iters: 0, nodes: 0 }; }
  while (Date.now() < deadline && nodes < limit) {
    iters++;
    let node = rootNode;
    let depth = 0;
    // 選択
    while (node.untried && node.untried.length === 0 && node.children && node.children.length) {
      let best: Node | null = null, bs = -Infinity;
      const ln = Math.log(node.n);
      for (const ch of node.children) {
        const s = ch.w / ch.n + c * Math.sqrt(ln / ch.n);
        if (s > bs) { bs = s; best = ch; }
      }
      node = best!;
      p.make(node.move); depth++;
    }
    // 展開
    if (p.winner < 0) {
      if (!node.untried) { p.generate(ms); node.untried = ms.slice(); node.children = []; }
      if (node.untried.length) {
        // 駒取りを先に展開
        let idx = node.untried.findIndex((m) => p.board[mvTo(m)] >= 0);
        if (idx < 0) idx = Math.floor(rng() * node.untried.length);
        const m = node.untried[idx];
        node.untried[idx] = node.untried[node.untried.length - 1]; node.untried.pop();
        const ch: Node = { move: m, parent: node, children: null, untried: null, n: 0, w: 0 };
        node.children!.push(ch);
        node = ch;
        p.make(m); depth++; nodes++;
      }
    }
    // プレイアウト
    let pl = 0;
    while (p.winner < 0 && pl < pd) {
      p.generate(ms);
      if (!ms.length) break;
      let pick = -1;
      for (let i = 0; i < ms.length; i++) { const v = p.board[mvTo(ms[i])]; if (v >= 0 && p.mask[v] === bit(K)) { pick = i; break; } }
      if (pick < 0 && rng() < 0.6) {
        const caps: number[] = [];
        for (let i = 0; i < ms.length; i++) if (p.board[mvTo(ms[i])] >= 0) caps.push(i);
        if (caps.length) pick = caps[Math.floor(rng() * caps.length)];
      }
      if (pick < 0) pick = Math.floor(rng() * ms.length);
      p.make(ms[pick]); pl++; nodes++;
    }
    // 評価（葉の手番視点の勝率）
    let v: number;
    if (p.winner >= 0) v = p.winner === p.turn ? 1 : 0;
    else v = 1 / (1 + Math.exp(-evaluate(p, w) / 600));
    if (pl % 2 === 1) v = 1 - v;
    for (let i = 0; i < pl; i++) p.unmake();
    // 逆伝播：node は直前に指した側の視点で勝率を持つ
    let n: Node | null = node;
    let val = 1 - v; // node.move を指した側から見た値
    while (n) {
      n.n++; n.w += val;
      val = 1 - val;
      if (n.parent) p.unmake();
      n = n.parent;
    }
    void depth;
  }
  let best = rootNode.children?.[0], bn = -1;
  for (const ch of rootNode.children ?? []) if (ch.n > bn) { bn = ch.n; best = ch; }
  return { best: best ? best.move : ms[0], iters, nodes };
}
