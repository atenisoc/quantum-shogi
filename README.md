# 量子将棋（将棋ったー方式）— ルールエンジン・思考エンジン・Webゲーム

ブラウザで遊べる量子将棋と、独立して使える量子将棋専用の思考エンジンです。サーバー・有料API不要、登録不要・広告なし。

- `dist/index.html` … 1ファイルで動くゲーム（スマホ縦1画面、思考は Web Worker）
- `src/engine/` … UI非依存のエンジン（そのまま別リポジトリとして公開できる構成）
  - `rules.ts` ルール・Hall収束・合法手生成・make/unmake・Zobrist
  - `reference.ts` 最大流による参照実装（テスト専用）
  - `eval.ts` 評価関数（周辺分布・王安全性など）＋評価ネットの補正
  - `nn2.ts` / `nn2_weights.ts` 評価ネット v2（手作り評価への補正、差分更新、int16量子化した学習済み重み）
  - `search.ts` 反復深化αβ・PVS・置換表・静止探索
  - `mcts.ts` 比較用 UCT
  - `agents.ts` ランダム・駒取り優先・探索AI
- `tools/` 自己対戦（Elo・信頼区間）、戦術問題集の生成と採点、ベンチマーク、評価ネットの学習（`nn2_gen` データ生成 / `nn2_train` 学習 / `nn2_pack` 量子化）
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

| 強さ | 思考時間 | 備考 |
|---|---|---|
| やさしい | 0.15秒 | 最善手から評価差120以内の手をランダムに選ぶ |
| ふつう | 0.7秒 | 手作り評価 |
| つよい | 2秒 | 手作り評価＋評価ネット v2（9×9のみ） |

## 評価ネット v2（v0.5）

αβ探索はそのままに、手作り評価へニューラルネットの「補正」を足す方式（NNUE風、AlphaZero型ではない）。

- 答え：自己対局の局面を20000ノード探索した評価値（駒の取り合い途中の局面は除外）
- 入力：盤上の駒1枚につき1特徴（手番側視点の 自/敵×81マス×状態26種）＋持ち駒・王候補数の密な入力24。隠れ層 32-16、差分更新
- データ：約8,000局・約68万局面、2周（RunPod CPU 32vCPU で約2.5時間）
- 同じ持ち時間で従来の評価と対戦：0.15秒 78.4%（400局）／0.7秒 86.5%（300局）／2秒 90.5%（200局）
- 詳細は `docs/RESULTS.md`

## 未対応・暫定事項

- 千日手（同一局面4回で引き分け）、指し手なし（手番側負け）は資料に記載がないための暫定ルール
- 局面編集UI、WASM化は未実装
- 将棋ったーのAIとの対戦比較は未実施（公開APIがなく、無断の自動対局はしない方針）

## ライセンス

MIT License（Copyright (c) 2026 atenisoc）。コード・画像とも既存のものは取り込んでいません（全て新規作成）。

GitHub: https://github.com/atenisoc/quantum-shogi
