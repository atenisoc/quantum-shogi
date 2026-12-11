import * as esbuild from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
const uri = (f, t) => `data:${t};base64,${readFileSync(f).toString("base64")}`;
const TITLE = uri("assets/title.jpg", "image/jpeg");
const KOMA = {};
for (const k of ["k","k2","r","b","g","s","n","l","p","_r","_b","_s","_n","_l","_p"]) KOMA[k] = uri(`assets/koma133/${k}.webp`, "image/webp");
const BANNERS = { win: uri("assets/ui133/banner_win.webp", "image/webp"), lose: uri("assets/ui133/banner_lose.webp", "image/webp"), draw: uri("assets/ui133/banner_draw.webp", "image/webp") };
const crownSvg = (q) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${q ? 36 : 24} 22'><path d='M2 7l5 4 5-8 5 8 5-4-2 11H4z' fill='#f2b705' stroke='#6b4a00' stroke-width='1.6' stroke-linejoin='round'/><rect x='4' y='17' width='16' height='3.4' rx='1' fill='#f2b705' stroke='#6b4a00' stroke-width='1.4'/>${q ? "<text x='29' y='18' text-anchor='middle' font-family='Arial,Helvetica,sans-serif' font-weight='900' font-size='17' fill='#b07800' stroke='#fff' stroke-width='0.6' paint-order='stroke'>?</text>" : ""}</svg>`);
const HEAD_META = `<meta name="description" content="駒の種類が動かすまで決まらない「量子将棋」（将棋ったー方式）を、スマホでもPCでも無料でCOMと対局できます。登録不要。候補の収束や王候補を図で確認しながら遊べます。">
<link rel="canonical" href="https://kayaigoing.org/quantum-shogi/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="kayaigoing">
<meta property="og:title" content="量子将棋 ― 駒の種類が決まらない将棋をCOMと対局">
<meta property="og:description" content="動かすまで正体が分からない駒で戦う量子将棋（将棋ったー方式）。無料・登録不要、スマホ対応。">
<meta property="og:url" content="https://kayaigoing.org/quantum-shogi/">
<meta property="og:image" content="https://kayaigoing.org/quantum-shogi/ogp.jpg">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoGame","name":"量子将棋","alternateName":"Quantum Shogi","description":"駒の種類が動かすまで決まらない量子将棋（将棋ったー方式）をCOMと対局できるブラウザゲーム","url":"https://kayaigoing.org/quantum-shogi/","inLanguage":"ja","genre":["将棋","ボードゲーム"],"gamePlatform":"Web browser","applicationCategory":"Game","operatingSystem":"Any","offers":{"@type":"Offer","price":"0","priceCurrency":"JPY"}}</script>`;
const HEAD_META_MINI = `<meta name="description" content="5×5の小さな盤で遊ぶ量子将棋の入門版。駒の種類が動かすまで決まらない量子将棋（将棋ったー方式）を、1局数分でCOMと対局できます。無料・登録不要、スマホ対応。">
<link rel="canonical" href="https://kayaigoing.org/quantum-shogi/mini5/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="kayaigoing">
<meta property="og:title" content="量子5五将棋 ― 5×5で遊ぶ量子将棋の入門版">
<meta property="og:description" content="駒の正体が動かすまで分からない量子将棋を、5×5の盤で手軽に。無料・登録不要、スマホ対応。">
<meta property="og:url" content="https://kayaigoing.org/quantum-shogi/mini5/">
<meta property="og:image" content="https://kayaigoing.org/quantum-shogi/ogp.jpg">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoGame","name":"量子5五将棋","alternateName":"Quantum Minishogi 5x5","description":"5×5の盤で遊ぶ量子将棋（将棋ったー方式）の入門版。COMと無料で対局できるブラウザゲーム","url":"https://kayaigoing.org/quantum-shogi/mini5/","inLanguage":"ja","genre":["将棋","ボードゲーム"],"gamePlatform":"Web browser","applicationCategory":"Game","operatingSystem":"Any","offers":{"@type":"Offer","price":"0","priceCurrency":"JPY"}}</script>`;
for (const [VARIANT, TITLE_TXT, OUT] of [["std9", "量子将棋", "dist/index.html"], ["mini5", "量子5五将棋", "dist/mini5/index.html"]]) {
const w = await esbuild.build({ entryPoints: ["src/ui/worker.ts"], bundle: true, minify: true, write: false, format: "iife", target: "es2020", define: { VARIANT_NAME: JSON.stringify(VARIANT) } });
const workerSrc = w.outputFiles[0].text;
const m = await esbuild.build({ entryPoints: ["src/ui/main.ts"], bundle: true, minify: true, write: false, format: "iife", target: "es2020", define: { WORKER_SRC: JSON.stringify(workerSrc), TITLE_IMG: JSON.stringify(TITLE), VARIANT_NAME: JSON.stringify(VARIANT), KOMA_IMGS: JSON.stringify(KOMA), BANNERS: JSON.stringify(BANNERS) } });
const TITLE_HTML = VARIANT === "mini5" ? "量子<span class=\"fz\">5五将棋</span>" : "量子<span class=\"fz\">将棋</span>";
const html = readFileSync("src/ui/index.html", "utf8").replaceAll("__TITLE_HTML__", TITLE_HTML).replace("<!--HEAD_META-->", () => VARIANT === "std9" ? HEAD_META : HEAD_META_MINI).replaceAll("__TITLE__", VARIANT === "std9" ? "量子将棋（将棋ったー方式）｜無料でCOMと対局できるブラウザ版" : "量子5五将棋｜5×5で遊ぶ量子将棋の入門版（無料・COM対局）").replaceAll("__CROWNQ__", JSON.stringify(crownSvg(true))).replaceAll("__CROWN__", JSON.stringify(crownSvg(false))).replace("__BOARD__", uri("assets/ui133/board_wood.webp", "image/webp")).replaceAll("__QPIECE_A__", uri("assets/qpiece_glassA.webp", "image/webp")).replaceAll("__QPIECE_B__", uri("assets/qpiece_glassB.webp", "image/webp")).replace("__WPIECE__", uri("assets/wpiece.webp", "image/webp")).replaceAll("__BTN__", uri("assets/btn.webp", "image/webp")).replaceAll("__TRAY__", uri("assets/tray.webp", "image/webp")).replaceAll("__WASHI__", uri("assets/washi.jpg", "image/jpeg")).replaceAll("__BG__", uri("assets/bg.jpg", "image/jpeg")).replaceAll("__CARD__", uri("assets/card.webp", "image/webp")).replace("<script>/*APP*/</script>", () => `<script>${m.outputFiles[0].text.replace(/<\/script/g, "<\\/script")}</script>`);
mkdirSync(OUT.replace(/\/index\.html$/, ""), { recursive: true });
writeFileSync(OUT, html);
console.log(OUT, (html.length / 1024).toFixed(1), "KB");
}
