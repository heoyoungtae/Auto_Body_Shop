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
    const svg = fs.readFileSync(path.join(dir, f), "utf8");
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
