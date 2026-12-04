import sys, asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":390,"height":780}, device_scale_factor=2)
        logs=[]
        pg.on("console", lambda m: logs.append(m.type+": "+m.text))
        pg.on("pageerror", lambda e: logs.append("ERR "+str(e)))
        await pg.goto("file:///home/claude/qshogi/dist/index.html")
        await pg.wait_for_timeout(500)
        await pg.screenshot(path="/home/claude/s1.png")
        # 先手: 7七(歩の列) の駒をタップ → 7六へ
        cells = await pg.query_selector_all(".cell")
        def idx(f, r): return (r-1)*9 + (9-f)
        await cells[idx(7,7)].click(); await pg.wait_for_timeout(200)
        await pg.screenshot(path="/home/claude/s2.png")
        await cells[idx(7,6)].click(); await pg.wait_for_timeout(2500)
        await pg.screenshot(path="/home/claude/s3.png")
        # 横に2マス動かして飛車確定を試す: 2八の駒(初期 飛車位置) を 4八? 3八が空いていないので 1八へ? 
        sh = await pg.evaluate("document.documentElement.scrollHeight")
        print("scrollHeight", sh)
        print("\n".join(logs))
        await b.close()
asyncio.run(main())
