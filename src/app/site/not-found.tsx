// 홈페이지 '없는 쪽'(대표 2026-12-08): 잘못 친 주소·지워진 글. 예전엔 직원 앱 주소로 넘어가 영어 기본 화면이 떴다.
// 홈페이지 틀(layout) 안에서 우리말로 알리고 첫 화면·견적 요청·전화로 이어 준다. 상태는 404 라 검색에 잡히지 않는다.
import Link from "@/app/_link";
import { siteBtn, siteData, SiteTitle } from "./_parts";

export default async function SiteNotFound() {
  const { shop, cfg } = await siteData();
  return (
    <div className="mx-auto max-w-2xl py-10">
      <SiteTitle eyebrow="404" help="site.missing" sub="주소가 바뀌었거나 글이 내려갔을 수 있습니다. 주소를 다시 확인해 주세요.">
        찾는 쪽이 없습니다
      </SiteTitle>
      <div className="flex flex-wrap gap-3">
        <Link href="/" className={siteBtn("red")}>
          첫 화면으로
        </Link>
        {cfg.requests && (
          <Link href="/request" className={siteBtn("line")}>
            사진으로 견적 요청
          </Link>
        )}
        {shop.phone && (
          <a href={`tel:${shop.tel}`} className={siteBtn("line")}>
            전화 {shop.phone}
          </a>
        )}
      </div>
    </div>
  );
}
