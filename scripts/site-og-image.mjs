// 홈페이지 공유 그림(카카오톡·문자 미리보기, 1200×630) 만들기: 첫 화면 기본 배경 + 어두운 바탕용 로고.
// 다시 만들기: node scripts/site-og-image.mjs → public/site-art/og.png
import sharp from "sharp";

const W = 1200, H = 630;
const bg = await sharp("public/site-art/hero.svg", { density: 96 }).resize(W, H, { fit: "cover" }).png().toBuffer();
const shade = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#0b0d10" opacity=".45"/></svg>`);
const logoW = 760;
const logo = await sharp("public/brand-default/logo-dark.png").resize({ width: logoW }).png().toBuffer();
const { height: logoH } = await sharp(logo).metadata();
await sharp(bg)
  .composite([
    { input: shade, top: 0, left: 0 },
    { input: logo, top: Math.round((H - logoH) / 2), left: Math.round((W - logoW) / 2) },
  ])
  .png({ compressionLevel: 9 })
  .toFile("public/site-art/og.png");
console.log("public/site-art/og.png", W, H);
