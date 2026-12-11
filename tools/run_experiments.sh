#!/bin/bash
# 評価項目アブレーション（同一ノード数）
cd "$(dirname "$0")/.."
OUT=results/ablation.jsonl
: > $OUT
N=3000
P=${PAIRS:-50}
for B in "ab:nodes=$N,w=material" "ab:nodes=$N,kLoc=0,kDanger=0,kDanger2=0,kEscape=0" "ab:nodes=$N,unc=0,handUncBonus=0" "ab:nodes=$N,sinkIter=0" "ab:nodes=$N,mob=3" "ab:nodes=$N,kDanger2=0" ; do
  node build/selfplay.js "ab:nodes=$N" "$B" $P 2 7 >> $OUT
done
# 枝刈りの効果（同一思考時間）
node build/selfplay.js "ab:time=150" "ab:time=150,lmr=0,fut=0" $P 2 11 >> results/pruning.jsonl
# 基準対局 200局
node build/selfplay.js "ab:time=100" capture 100 2 3 > results/vs_capture.jsonl
node build/selfplay.js capture random 100 2 3 > results/capture_vs_random.jsonl
echo DONE >> $OUT
