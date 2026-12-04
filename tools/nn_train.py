# 小型評価ネットの学習（numpy・CPU）
# python3 tools/nn_train.py feats.bin out.json [h1=64] [h2=32] [epochs=12]
import sys, json, os, numpy as np, time
path, outp = sys.argv[1], sys.argv[2]
h1 = int(sys.argv[3]) if len(sys.argv) > 3 else 64
h2 = int(sys.argv[4]) if len(sys.argv) > 4 else 32
EPOCHS = int(sys.argv[5]) if len(sys.argv) > 5 else 12
raw = open(path, 'rb').read()
S, E, D = np.frombuffer(raw[:12], np.int32)
o = 12
cnt = np.frombuffer(raw[o:o+4*S], np.int32); o += 4*S
lab = np.frombuffer(raw[o:o+4*S], np.float32); o += 4*S
grp = np.frombuffer(raw[o:o+4*S], np.int32); o += 4*S
OFF = np.frombuffer(raw[o:o+4*S], np.float32).copy(); o += 4*S
if os.environ.get('NOBASE'): OFF[:] = 0
IDX = np.frombuffer(raw[o:o+4*E], np.int32); o += 4*E
VAL = np.frombuffer(raw[o:o+4*E], np.float32)
start = np.concatenate([[0], np.cumsum(cnt)[:-1]])
rng = np.random.default_rng(1)
# 検証：最後の15%の元局面（同じ局面の左右反転は同じ側に入る）
ng = grp.max() + 1
vgroups = grp >= int(ng * 0.85)
tr = np.where(~vgroups)[0]; va = np.where(vgroups)[0]
print(f"samples={S} train={len(tr)} valid={len(va)} input={D} h1={h1} h2={h2}", flush=True)

W1 = (rng.standard_normal((D, h1)) * 0.05).astype(np.float32); b1 = np.full(h1, 0.1, np.float32)
W2 = (rng.standard_normal((h2, h1)) * np.sqrt(1/h1)).astype(np.float32); b2 = np.full(h2, 0.1, np.float32)
W3 = (rng.standard_normal(h2) * 0.01).astype(np.float32); b3 = np.float32(0)
params = [W1, b1, W2, b2, W3]
m = [np.zeros_like(x) for x in params] + [0.0]; v = [np.zeros_like(x) for x in params] + [0.0]
import os
LR, L2, B = float(os.environ.get("LR", "1e-3")), float(os.environ.get("L2", "1e-4")), 256

def gather(rows):
    c = cnt[rows]; st = start[rows]
    seg = np.repeat(np.arange(len(rows)), c)
    pos = np.concatenate([np.arange(s, s+k) for s, k in zip(st, c)])
    return seg, IDX[pos], VAL[pos]

def forward(rows):
    seg, ix, vl = gather(rows)
    z1 = np.tile(b1, (len(rows), 1))
    np.add.at(z1, seg, W1[ix] * vl[:, None])
    a1 = np.clip(z1, 0, 1)
    z2 = a1 @ W2.T + b2
    a2 = np.clip(z2, 0, 1)
    out = a2 @ W3 + b3 + OFF[rows]
    return (seg, ix, vl, z1, a1, z2, a2, out)

def loss_of(rows):
    tot = 0.0
    for k in range(0, len(rows), 4096):
        r = rows[k:k+4096]
        out = forward(r)[-1]
        pr = 1/(1+np.exp(-out)); y = lab[r]
        tot += float(np.sum(-(y*np.log(pr+1e-7)+(1-y)*np.log(1-pr+1e-7))))
    return tot/len(rows)

pv = 1/(1+np.exp(-OFF[va])); yv = lab[va]
base = float(np.mean(-(yv*np.log(pv+1e-7)+(1-yv)*np.log(1-pv+1e-7))))
print(f"baseline(手作り評価のみ) valid BCE={base:.4f}", flush=True)
step = 0; best = 9; bestp = None
for ep in range(EPOCHS):
    t0 = time.time(); rng.shuffle(tr)
    lr = LR * (0.5 if ep >= EPOCHS*0.6 else 1) * (0.5 if ep >= EPOCHS*0.85 else 1)
    for k in range(0, len(tr), B):
        rows = tr[k:k+B]
        seg, ix, vl, z1, a1, z2, a2, out = forward(rows)
        pr = 1/(1+np.exp(-out)); y = lab[rows]
        g = (pr - y) / len(rows)
        gW3 = a2.T @ g; gb3 = g.sum()
        da2 = np.outer(g, W3) * ((z2 > 0) & (z2 < 1))
        gW2 = da2.T @ a1; gb2 = da2.sum(0)
        da1 = (da2 @ W2) * ((z1 > 0) & (z1 < 1))
        gb1 = da1.sum(0)
        gW1 = np.zeros_like(W1)
        np.add.at(gW1, ix, da1[seg] * vl[:, None])
        grads = [gW1 + L2*W1, gb1, gW2 + L2*W2, gb2, gW3 + L2*W3]
        step += 1
        for i, (pp, gg) in enumerate(zip(params, grads)):
            m[i] = 0.9*m[i] + 0.1*gg; v[i] = 0.999*v[i] + 0.001*gg*gg
            pp -= lr * (m[i]/(1-0.9**step)) / (np.sqrt(v[i]/(1-0.999**step)) + 1e-8)
        m[5] = 0.9*m[5] + 0.1*gb3; v[5] = 0.999*v[5] + 0.001*gb3*gb3
        b3 -= lr * (m[5]/(1-0.9**step)) / (np.sqrt(v[5]/(1-0.999**step)) + 1e-8)
    vl_ = loss_of(va); tl_ = loss_of(tr[:20000])
    print(f"epoch {ep+1} train={tl_:.4f} valid={vl_:.4f} ({time.time()-t0:.0f}s)", flush=True)
    if vl_ < best:
        best = vl_; bestp = [x.copy() for x in params] + [float(b3)]
W1, b1, W2, b2, W3, b3 = bestp
json.dump({"h1": h1, "h2": h2, "W1": [round(float(x), 5) for x in W1.ravel()], "b1": b1.tolist(), "W2": W2.ravel().tolist(), "b2": b2.tolist(), "W3": W3.tolist(), "b3": float(b3), "validBCE": float(best), "baseline": float(base)}, open(outp, "w"))
# パリティ確認用：最初の5サンプルの出力
params = [W1, b1, W2, b2, W3]
print("first5", [round(float(x), 5) for x in forward(np.arange(5))[-1]], "best valid", round(best, 4))
