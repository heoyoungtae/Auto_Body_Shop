// 작업장 태블릿 홈 화면 설치 정보(대표 2026-12-10 "태블릿은 전체 화면 모드가 기본").
// 회사 전체 설치 모양(설정 › 앱 설정)과 따로, 이 화면만 홈 화면 아이콘으로 열고 전체 화면으로 보인다(설정 › 작업장 태블릿 '전체 화면'을 끄면 standalone).
import { getDb } from "@/db/runtime";
import { loadAppLook } from "@/modules/platform/app-look";
import { brandSize, brandUrl, loadBrand } from "@/modules/platform/brand-assets";
import { loadTablet } from "@/modules/repair/tablet";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await getDb();
  const [cfg, look, brand] = await Promise.all([loadTablet(db), loadAppLook(db), loadBrand(db)]);
  const [w, h] = brandSize(brand, "app-icon");
  const icons = brand["app-icon"]
    ? [{ src: brandUrl(brand, "app-icon"), sizes: `${w}x${h}`, type: "image/png", purpose: "any" }]
    : [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ];
  const body = {
    id: "/work/tablet",
    name: `${look.shortName} 작업장 태블릿`,
    short_name: "작업장",
    lang: "ko",
    start_url: "/work/tablet",
    scope: "/",
    display: cfg.fullscreen ? "fullscreen" : "standalone",
    orientation: "any",
    background_color: look.bgColor,
    theme_color: look.themeColor,
    icons,
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-store" } });
}
