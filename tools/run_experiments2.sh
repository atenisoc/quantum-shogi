#!/bin/bash
cd "$(dirname "$0")/.."
# 前の実験の終了を待つ
while ! grep -q DONE results/ablation.jsonl; do sleep 5; done
OUT=results/exp2.jsonl
: > $OUT
node build/selfplay2.js "ab:time=150" "mcts:time=150" 25 2 21 >> $OUT
node build/selfplay2.js "ab:time=150" "ab:time=150,mob=0" 50 2 22 >> $OUT
node build/selfplay2.js "ab:nodes=3000,kDanger2=0" "ab:nodes=3000,kDanger2=0,kLoc=1500" 50 2 23 >> $OUT
node build/selfplay2.js "ab:nodes=3000,kDanger2=0" "ab:nodes=3000,kDanger2=0,kLoc=500" 50 2 24 >> $OUT
node build/tactics.js eval 100 test >> $OUT
node build/tactics.js eval 1000 test >> $OUT
echo DONE >> $OUT
