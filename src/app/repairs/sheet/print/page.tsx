// 입고 차량 현황 A4 한 장 인쇄(대표 2026-12-05 "이 포맷은 인쇄를 눌렀을 때 화면으로"): 실시간 화면의 '인쇄'를 누르면
// 같은 탭에서 이 미리보기가 뜨고, 맨 위 '인쇄'로 뽑는다. 줄이 적으면 행 높이를 늘려 한 쪽을 채우고 많으면 줄인다(_fit-page).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { requireUser } from "../../../_lib/session";
import { PageTitle } from "../../../_ui";
import { PreviewZoom } from "../../../_preview-zoom";
import { PrintButton } from "../../[id]/estimate/[eid]/print/print-button";
import { ShopSheetView } from "../shop-sheet-view";

export default async function ShopSheetPrint() {
  const user = await requireUser();
  const db = await getDb();
  const s = await shopSheet(db);
  const owner = can(user, "settings.edit");
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.shopSheet"
          crumbs={[{ label: "입고 차량 현황", href: "/repairs/sheet" }]}
          actions={<PrintButton label="인쇄" />}
        >
          입고 차량 현황 인쇄
        </PageTitle>
      </div>
      <PreviewZoom
        title="입고 차량 현황"
        back="/repairs/sheet"
        notice={
          s.rsc && !s.rsc.ok ? (
            <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              관제시스템을 읽지 못했습니다: {s.rsc.error}. 테크베이 차도 우리 앱 공정으로 실었습니다.{" "}
              {owner && (
                <Link href="/settings/techbay?tab=rsc" className="font-semibold text-[var(--accent)] underline">
                  관제시스템 설정
                </Link>
              )}
            </p>
          ) : null
        }
      >
        <ShopSheetView s={s} />
      </PreviewZoom>
    </div>
  );
}
