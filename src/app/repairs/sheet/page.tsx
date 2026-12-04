// 입고 차량 현황 A4 한 장(대표 2026-12-04 "업무 시작 전 현재 입고된 차량 현황을 A4 용지 한 장으로 출력").
// 입고·진단 화면과 홈의 '현황 인쇄' 단추로 같은 탭에서 열린다(새 탭 없음, PR #211·#224 방식).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { requireUser } from "../../_lib/session";
import { PreviewZoom } from "../../_preview-zoom";
import { PageTitle } from "../../_ui";
import { ShopSheetView } from "./shop-sheet-view";

export default async function ShopSheetPage({
  searchParams,
}: {
  searchParams: Promise<{ back?: string }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const s = await shopSheet(db);
  const back =
    q.back && q.back.startsWith("/") && !q.back.startsWith("//")
      ? q.back
      : "/repairs";
  const owner = can(user, "settings.edit");
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.shopSheet"
          crumbs={[{ label: "입고·진단", href: "/repairs" }]}
        >
          입고 차량 현황
        </PageTitle>
      </div>
      <PreviewZoom
        title="입고 차량 현황"
        back={back}
        notice={
          s.rsc && !s.rsc.ok ? (
            <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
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
            <p className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--muted)]">
              테크베이 차의 남은 작업을 관제시스템에서 읽으려면{" "}
              <Link
                href="/settings/techbay?tab=rsc"
                className="font-semibold text-[var(--accent)] underline"
              >
                설정 › 테크베이 › 관제시스템
              </Link>
              에 아이디·비밀번호를 넣어 주세요.
            </p>
          ) : null
        }
      >
        <ShopSheetView s={s} />
      </PreviewZoom>
    </div>
  );
}
