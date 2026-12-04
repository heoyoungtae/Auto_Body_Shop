// 입고 차량 현황(대표 2026-12-04): 업무 시작 전 입고된 차와 남은 작업을 보고 A4 한 장으로 뽑는다.
// 수리 업무 첫 메뉴. 사이드 메뉴가 보이는 보통 화면에 A4 모양으로 보여 주고, '인쇄'는 종이만 뽑는다(메뉴·머리줄은 인쇄에서 빠짐).
// 줄이 적으면 행 높이를 늘려 한 쪽을 채우고(메모 칸이 넓어짐), 많으면 한 쪽에 맞게 줄인다(_fit-page).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { requireUser } from "../../_lib/session";
import { PageTitle } from "../../_ui";
import { PrintButton } from "../[id]/estimate/[eid]/print/print-button";
import { ShopSheetView } from "./shop-sheet-view";

export default async function ShopSheetPage() {
  const user = await requireUser();
  const db = await getDb();
  const s = await shopSheet(db);
  const owner = can(user, "settings.edit");
  return (
    <div>
      <div className="no-print mb-3">
        <PageTitle
          help="repairs.shopSheet"
          sub="업무 시작 전 입고된 차와 차마다 남은 작업. 테크베이 차는 관제시스템 공정 진행 중의 체크 안 된 작업입니다."
          actions={<PrintButton label="인쇄" />}
        >
          입고 차량 현황
        </PageTitle>
        {s.rsc && !s.rsc.ok ? (
          <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
            관제시스템을 읽지 못했습니다: {s.rsc.error}. 테크베이 차도 우리 앱
            공정으로 실었습니다.{" "}
            {owner && (
              <Link
                href="/settings/techbay?tab=rsc"
                className="font-semibold text-[var(--accent)] underline"
              >
                관제시스템 설정
              </Link>
            )}
          </p>
        ) : !s.rsc && owner ? (
          <p className="mt-2 rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--muted)]">
            테크베이 차의 남은 작업을 관제시스템에서 읽으려면{" "}
            <Link
              href="/settings/techbay?tab=rsc"
              className="font-semibold text-[var(--accent)] underline"
            >
              설정 › 테크베이 › 관제시스템
            </Link>
            에 아이디·비밀번호를 넣어 주세요.
          </p>
        ) : null}
      </div>
      {/* 화면에서는 A4 종이 모양(가로가 좁으면 옆으로 밀어 봄), 인쇄에서는 그냥 흐름대로 */}
      <div className="overflow-x-auto print:overflow-visible">
        <div className="sheet-paper">
          <ShopSheetView s={s} />
        </div>
      </div>
    </div>
  );
}
