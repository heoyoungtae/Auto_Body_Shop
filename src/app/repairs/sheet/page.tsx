// 입고 차량 현황(대표 2026-12-04, 12-05 "메뉴 누르면 실시간 현황, A4 양식은 인쇄를 눌렀을 때"):
// 수리 업무 첫 메뉴. 메뉴를 누르면 실시간 현황(숫자 상자로 거르기·수리 건 바로 가기, 설정한 간격마다 저절로 새로 봄),
// '인쇄'를 누르면 같은 탭에서 A4 한 장 양식 미리보기(print/)로 가서 거기서 뽑는다.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { requireUser } from "../../_lib/session";
import { PageTitle } from "../../_ui";
import { PrintLink } from "../../_print-link";
import { LiveRefresh } from "../../money/bank/live-refresh";
import { LiveView } from "./live-view";

const hm = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(iso));

export default async function ShopSheetPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const { v } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const s = await shopSheet(db);
  const owner = can(user, "settings.edit");
  return (
    <div>
      <div className="mb-3">
        <PageTitle
          help="repairs.shopSheet"
          sub={
            <>
              {hm(s.at)} 기준 <LiveRefresh seconds={s.live} />
            </>
          }
          actions={<PrintLink href="/repairs/sheet/print">인쇄</PrintLink>}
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
      <LiveView s={s} initialView={v === "plan" || v === "list" || v === "work" ? v : undefined} canMove={can(user, "workplace.edit")} canEdit={can(user, "workplace.edit")} />
    </div>
  );
}
