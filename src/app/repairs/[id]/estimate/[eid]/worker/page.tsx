// 작업 지시서 · 견적 항목별(대표 2026-12-02 작업자용 견적표 → 12-11 이름 바꿈): 차에 붙여 둘 한 장, 금액 없음. 승인된 최신 차수 기준(아니면 알림).
import { redirectIfGone } from "../_gone";
// 관제 공정 열은 뺌(대표 2026-12-11, 파츠별에서 봄)
import { damageTags } from "@/modules/repair/item-link";
import { techbayOrderOfRo } from "@/modules/repair/item-link-store";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { loadRules } from "@/modules/partner/techbay-check";
import Link from "@/app/_link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { workOrder } from "@/db/schema";
import { getEstimate, listEstimates } from "@/modules/repair/estimate";
import { listDamage } from "@/modules/repair/service";
import { carOf } from "@/modules/repair/body-map";
import { seoulDateTime } from "@/modules/platform/time";
import { requireUser } from "../../../../../_lib/session";
import { PageTitle } from "../../../../../_ui";
import { OrderSheetTabs } from "../../../../order-sheet-tabs";
import { PrintButton } from "../print/print-button";
import { WorkerSheet, workerLines } from "../../../../worker-sheet";
import { FitPaperBar } from "../../../../../_fit-paper";

export default async function WorkerPrint({ params }: { params: Promise<{ id: string; eid: string }> }) {
  const { id: roId, eid } = await params;
  await requireUser();
  const db = await getDb();
  await redirectIfGone(db, roId, eid, "/worker");
  const e = await getEstimate(db, eid);
  const [damages, list, [wo]] = await Promise.all([
    listDamage(db, e.repairOrderId),
    listEstimates(db, e.repairOrderId),
    db.select({ dueDate: workOrder.dueDate, note: workOrder.note }).from(workOrder).where(eq(workOrder.repairOrderId, e.repairOrderId)).orderBy(desc(workOrder.createdAt)).limit(1),
  ]);
  const latest = list.find((x) => x.status === "accepted" || x.status === "partial");
  const other = latest && latest.id !== e.id ? latest : null;
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.workerSheet"
          crumbs={[{ label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` }, { label: `견적 ${e.docNo}`, href: `/repairs/${roId}/estimate/${eid}` }]}
          actions={
            <>
              <OrderSheetTabs base={`/repairs/${roId}/estimate/${eid}/worker`} now="lines" />
              <PrintButton label="인쇄" />
            </>
          }
        >
          작업 지시서 {e.docNo}
        </PageTitle>
      </div>
      {/* 메뉴가 보이는 보통 화면에 A4 종이, 위 가운데 화면 폭·한 장 맞춤(대표 2026-12-09 "화면 속에 넣어라") */}
      {other && (
            <p className="no-print mb-3 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              이 견적보다 새로 승인된 차수가 있습니다.{" "}
              <Link href={`/repairs/${roId}/estimate/${other.id}/worker`} className="font-semibold text-[var(--accent)] underline">
                {other.docNo}({other.rev}차)로 뽑기
              </Link>
            </p>
      )}
      <FitPaperBar />
      <WorkerSheet paper e={e} damages={damages} words={compileRules(await loadRules(db)).text} car={carOf(e.vehicle)} dueDate={wo?.dueDate ?? e.dueDate} orderNote={wo?.note ?? null} printedAt={seoulDateTime(new Date())} tags={Object.fromEntries(damageTags(damages, !!(await techbayOrderOfRo(db, e.repairOrderId))))} />
    </div>
  );
}
