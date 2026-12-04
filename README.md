# 量子将棋（将棋ったー方式）— ルールエンジン・思考エンジン・Webゲーム

ブラウザで遊べる量子将棋と、独立して使える量子将棋専用の思考エンジンです。サーバー・有料API不要、登録不要・広告なし。

- `dist/index.html` … 1ファイルで動くゲーム（スマホ縦1画面、思考は Web Worker）
- `src/engine/` … UI非依存のエンジン（そのまま別リポジトリとして公開できる構成）
  - `rules.ts` ルール・Hall収束・合法手生成・make/unmake・Zobrist
  - `reference.ts` 最大流による参照実装（テスト専用）
  - `eval.ts` 評価関数（周辺分布・王安全性など）
  - `search.ts` 反復深化αβ・PVS・置換表・静止探索
  - `mcts.ts` 比較用 UCT
  - `agents.ts` ランダム・駒取り優先・探索AI
- `tools/` 自己対戦（Elo・信頼区間）、戦術問題集の生成と採点、ベンチマーク
- `test/` 自動テスト
- `docs/DESIGN.md` 調査結果・ルール解釈・設計
- `docs/RESULTS.md` 実測結果

## 使い方

```bash
npm install
npm test            # ルールエンジンの自動テスト（約3分）
npm run build       # dist/index.html を生成
npm run build:tools
node build/selfplay.js "ab:time=100" capture 100 2 3      # 100ペア=200局
node build/selfplay.js "ab:nodes=3000" "ab:nodes=3000,kDanger2=0" 50
node build/tactics.js gen 160 2      # 戦術問題集を生成（厳密探索で正解を確定）
node build/tactics.js eval 1000 test # 評価用セットで正答率
```

エージェント指定：`random` / `capture` / `mcts:time=150` / `ab:time=ms` / `ab:nodes=n`。`ab:` には評価重み（`kLoc=1500` など `DEFAULT_WEIGHTS` の数値項目）、`lmr=0`、`fut=0`、`w=material` を付けられます。

自己対戦は各開始局面（ランダムな静かな手2手）を先後入れ替えで2局ずつ、対局ごとに別の乱数シードで行います。

## 難易度

| Lv | 思考時間 | 備考 |
|---|---|---|
| 1 | 0.1秒 | 最善手から評価差120以内の手をランダムに選ぶ |
| 2 | 0.3秒 | |
| 3 | 1秒 | PC で深さ3前後 |
| 4 | 2秒 | 既定 |
| 5 | 10秒 | |
| 研究 | 任意 | |

## 未対応・暫定事項

- 千日手（同一局面4回で引き分け）、指し手なし（手番側負け）は資料に記載がないための暫定ルール
- 局面編集UI、WASM化、評価重みの本格自動調整（SPSA）は未実装
- 将棋ったーのAIとの対戦比較は未実施（公開APIがなく、無断の自動対局はしない方針）

## ライセンス

MIT License（Copyright (c) 2026 atenisoc）。コード・画像とも既存のものは取り込んでいません（全て新規作成）。

GitHub: https://github.com/atenisoc/quantum-shogi
