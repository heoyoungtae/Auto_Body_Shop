// 작업자용 견적표 인쇄(대표 2026-12-02): 차에 붙여 둘 한 장, 금액 없음. 승인된 최신 차수 기준(아니면 알림).
import { damageTags } from "@/modules/repair/item-link";
import { sheetRscOf, techbayOrderOfRo } from "@/modules/repair/item-link-store";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { loadRules } from "@/modules/partner/techbay-check";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { workOrder } from "@/db/schema";
import { getEstimate, listEstimates } from "@/modules/repair/estimate";
import { listDamage } from "@/modules/repair/service";
import { carOf } from "@/modules/repair/body-map";
import { seoulDateTime } from "@/modules/platform/time";
import { requireUser } from "../../../../../_lib/session";
import { buttonClass, PageTitle } from "../../../../../_ui";
import { PrintButton } from "../print/print-button";
import { WorkerSheet, workerLines } from "../../../../worker-sheet";
import { PreviewZoom } from "../../../../../_preview-zoom";

export default async function WorkerPrint({ params }: { params: Promise<{ id: string; eid: string }> }) {
  const { id: roId, eid } = await params;
  await requireUser();
  const db = await getDb();
  const e = await getEstimate(db, eid);
  const [damages, list, [wo]] = await Promise.all([
    listDamage(db, e.repairOrderId),
    listEstimates(db, e.repairOrderId),
    db.select({ dueDate: workOrder.dueDate, note: workOrder.note }).from(workOrder).where(eq(workOrder.repairOrderId, e.repairOrderId)).orderBy(desc(workOrder.createdAt)).limit(1),
  ]);
  const latest = list.find((x) => x.status === "accepted" || x.status === "partial");
  const other = latest && latest.id !== e.id ? latest : null;
  // 관제 공정(대표 2026-12-07): 공정 칸이 관제와 짝지어졌으면 번호마다 함께 적는다. 못 읽으면 null → 지금처럼
  const lines = workerLines(e);
  const ids = new Set(damages.map((d) => d.id));
  const rscRows = [
    ...damages.map((d) => ({ key: d.id, seq: d.seq, lineIds: lines.filter((l) => l.damageId === d.id).map((l) => l.id) })).filter((r) => r.lineIds.length),
    { key: "loose", seq: null, lineIds: lines.filter((l) => !l.damageId || !ids.has(l.damageId)).map((l) => l.id) },
  ];
  const rsc = await sheetRscOf(db, e.repairOrderId, rscRows).catch(() => null);

  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.workerSheet"
          crumbs={[{ label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` }, { label: `견적 ${e.docNo}`, href: `/repairs/${roId}/estimate/${eid}` }]}
          actions={
            <>
              <Link href={`/repairs/${roId}/estimate/${eid}/worker/parts`} className={buttonClass("secondary")}>
                작업별로
              </Link>
              <PrintButton label="인쇄" />
            </>
          }
        >
          작업자용 견적표 {e.docNo}
        </PageTitle>
      </div>
      <PreviewZoom
        title={`작업자용 견적표 ${e.docNo}`}
        back={`/repairs/${roId}/estimate/${eid}`}
        notice={
          other && (
            <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              이 견적보다 새로 승인된 차수가 있습니다.{" "}
              <Link href={`/repairs/${roId}/estimate/${other.id}/worker`} className="font-semibold text-[var(--accent)] underline">
                {other.docNo}({other.rev}차)로 뽑기
              </Link>
            </p>
          )
        }
      >
        <WorkerSheet e={e} damages={damages} words={compileRules(await loadRules(db)).text} car={carOf(e.vehicle)} dueDate={wo?.dueDate ?? e.dueDate} orderNote={wo?.note ?? null} printedAt={seoulDateTime(new Date())} tags={Object.fromEntries(damageTags(damages, !!(await techbayOrderOfRo(db, e.repairOrderId))))} rsc={rsc} />
      </PreviewZoom>
    </div>
  );
}
