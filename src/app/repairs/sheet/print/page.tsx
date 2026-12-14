// 입고 차량 현황 A4 한 장 인쇄(대표 2026-12-05 "이 포맷은 인쇄를 눌렀을 때 화면으로", "사이드 메뉴·머리줄은 정상 화면으로"):
// 실시간 화면의 '인쇄'를 누르면 같은 탭에서 이 화면으로 온다. 사이드 메뉴·머리줄이 그대로 있는 보통 화면에 A4 종이 모양으로 보여 주고,
// '인쇄'는 종이만 뽑는다(메뉴·머리줄은 인쇄에서 빠짐). 줄이 적으면 행 높이를 늘려 한 쪽을 채우고 많으면 줄인다(_fit-page).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { requireUser } from "../../../_lib/session";
import { PageTitle } from "../../../_ui";
import { PrintButton } from "../../[id]/estimate/[eid]/print/print-button";
import { BatchSheetView, ShopSheetView } from "../shop-sheet-view";

export default async function ShopSheetPrint() {
  const user = await requireUser();
  const db = await getDb();
  const s = await shopSheet(db);
  const owner = can(user, "settings.edit");
  return (
    <div>
      <div className="no-print mb-3">
        <PageTitle
          help="repairs.shopSheet"
          actions={<PrintButton label="인쇄" />}
        >
          입고 차량 현황 인쇄
        </PageTitle>
        {s.rsc && !s.rsc.ok && (
          <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
            관제시스템을 읽지 못했습니다: {s.rsc.error}. 테크베이 차도 우리 앱 공정으로 실었습니다.{" "}
            {owner && (
              <Link href="/settings/techbay?tab=rsc" className="font-semibold text-[var(--accent)] underline">
                관제시스템 설정
              </Link>
            )}
          </p>
        )}
      </div>
      {/* 화면에서는 A4 종이 모양(가로가 좁으면 옆으로 밀어 봄), 인쇄에서는 그냥 흐름대로 */}
      <div className="overflow-x-auto print:overflow-visible">
        <div className="sheet-paper mx-auto">
          <ShopSheetView s={s} />
        </div>
        {/* 2쪽: 작업별 보기(설정 › 테크베이 › 관제시스템에서 끔) */}
        {s.batchPrint && s.batch && (
          <div className="sheet-paper mx-auto mt-4 break-before-page print:mt-0">
            <BatchSheetView s={s} />
          </div>
        )}
      </div>
    </div>
  );
}
