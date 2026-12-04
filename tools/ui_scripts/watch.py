import asyncio, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width":390,"height":780}, device_scale_factor=2)
        pg = await ctx.new_page()
        logs=[]
        pg.on("console", lambda m: logs.append(m.type+": "+m.text))
        pg.on("pageerror", lambda e: logs.append("ERR "+str(e)))
        await pg.goto("file:///home/claude/qshogi/dist/index.html")
        await pg.evaluate("""localStorage.setItem('qshogi.game', JSON.stringify({v:1,hist:[],settings:{mode:'watch',humanSide:0,level:0,detail:true,researchSec:30},evalHist:[null],explanations:[null]}))""")
        await pg.reload()
        for i in range(12):
            await pg.wait_for_timeout(5000)
            t = await pg.inner_text("#turn")
            print(t)
            if "勝ち" in t or "引き" in t: break
        await pg.screenshot(path="/home/claude/w1.png")
        print(await pg.inner_text("#info"))
        print("\n".join(logs[-10:]))
        await b.close()
asyncio.run(main())
