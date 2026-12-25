// public/car/*.svg 를 viewBox 크기 그대로 PNG로 찍는다(glass-lamp.py 입력). node scripts/car-art/rast.cjs /tmp/car-png
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const out = process.argv[2] || "/tmp/car-png";
const dir = path.join(__dirname, "../../public/car");
fs.mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
    // 주름선(data-fold, 가늘고 옅은 층)도 경계선과 한 선으로 찍는다(선 굵기·진하기·겹침이 예전과 같게):
    // glass-lamp.py 가 선으로 나뉜 칸·차 모양을 셀 때 주름선을 나누기 전과 같은 결과가 나온다
    let svg = fs.readFileSync(path.join(dir, f), "utf8");
    const fold = svg.match(/<path data-fold="1"[^>]* d="([^"]*)"\/>\n?/);
    if (fold) svg = svg.replace(fold[0], "").replace(/(<path fill="none"[^>]* d="[^"]*)"/, `$1\n${fold[1]}"`);
    // 채운 모양 그림(그랜저): 가리개를 빼면 주름선이 예전 굵기로 돌아오므로 옅은 가는 주름선 층은 뺀다
    svg = svg.replace(/ mask="url\(#fold\)"/g, "").replace(/<g data-fold="1"[^>]*>[\s\S]*?<\/g>/g, "");
    const [, , w, h] = svg
      .match(/viewBox="([\d.\s]+)"/)[1]
      .trim()
      .split(/\s+/)
      .map(Number);
    await p.setViewportSize({ width: Math.ceil(w), height: Math.ceil(h) });
    await p.setContent(
      `<html><body style="margin:0;background:#fff">${svg.replace("<svg", `<svg width="${w}" height="${h}"`)}</body></html>`,
    );
    await p.screenshot({
      path: path.join(out, f.replace(".svg", ".png")),
      clip: { x: 0, y: 0, width: Math.ceil(w), height: Math.ceil(h) },
    });
  }
  await b.close();
})();
