// 작업자용 작업별 인쇄(파츠×작업, 대표 2026-12-05). 작업 지시서가 이 견적의 파츠×작업이면 그 칸(끝난 칸 ✓),
import { redirectIfGone } from "../../_gone";
// 아니면 승인 견적 줄을 같은 기준(설정 › 작업·검사 기준 › 파츠×작업)으로 나눈 칸을 보여 준다.
import Link from "@/app/_link";
import { rscPartInfo } from "@/modules/repair/rsc-part-tags";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser, estimateLine, workOrder, workStep } from "@/db/schema";
import { getEstimate, listEstimates } from "@/modules/repair/estimate";
import { listDamage } from "@/modules/repair/service";
import { carOf } from "@/modules/repair/body-map";
import { cellsFor } from "@/modules/repair/work";
import { seoulDateTime } from "@/modules/platform/time";
import { planWorkMap, roWorkMap } from "@/modules/repair/work-map-store";
import { requireUser } from "../../../../../../_lib/session";
import { PageTitle } from "../../../../../../_ui";
import { OrderSheetTabs } from "../../../../../order-sheet-tabs";
import { PrintButton } from "../../print/print-button";
import { PartsSheet, type SheetCell } from "../../../../../parts-sheet";
import { workerLines } from "../../../../../worker-sheet";
import { FitPaperBar } from "../../../../../../_fit-paper";

export default async function PartsPrint({
  params,
}: {
  params: Promise<{ id: string; eid: string }>;
}) {
  const { id: roId, eid } = await params;
  await requireUser();
  const db = await getDb();
  await redirectIfGone(db, roId, eid, "/worker/parts");
  const e = await getEstimate(db, eid);
  const [damages, list, [wo]] = await Promise.all([
    listDamage(db, e.repairOrderId),
    listEstimates(db, e.repairOrderId),
    db
      .select()
      .from(workOrder)
      .where(eq(workOrder.repairOrderId, e.repairOrderId))
      .orderBy(desc(workOrder.createdAt))
      .limit(1),
  ]);
  const latest = list.find(
    (x) => x.status === "accepted" || x.status === "partial",
  );
  const other = latest && latest.id !== e.id ? latest : null;
  // 작업 지시서 칸을 쓰는 때: 파츠×작업 방식이고 이 견적으로 만든(또는 바꾼) 지시서
  const fromOrder = !!wo && wo.mode === "parts" && wo.estimateId === e.id;
  let cells: SheetCell[];
  // 그림은 수리 건 작업 패널과 같은 모양(차체 빗금·탈부착 따로, 대표 2026-12-12)
  let wmap: Awaited<ReturnType<typeof planWorkMap>> | null = null;
  if (fromOrder) {
    const steps = await db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, wo.id));
    const ids = [
      ...new Set(steps.map((s) => s.endedBy).filter((x): x is string => !!x)),
    ];
    const users = ids.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, ids))
      : [];
    const nm = new Map(users.map((u) => [u.id, u.name]));
    // 같은 이름 관제 파츠(기타 부품 #1·#2·#3)를 줄로 나누고 맡은 요청 글을 붙인다(대표 2026-12-12)
    const rp = await rscPartInfo(db, steps, [roId]);
    cells = steps
      .filter((s) => s.process !== "rework")
      .map((s) => ({
        part: s.part,
        process: s.process,
        lineIds: s.lineIds,
        done: !!s.endedAt,
        who: s.endedBy ? (nm.get(s.endedBy) ?? null) : null,
        auto: s.rscAuto,
        ...rp.ofCell(s),
      }));
    wmap = await roWorkMap(db, roId, damages);
  } else {
    const ids = new Set(workerLines(e).map((l) => l.id));
    const rows = await db
      .select()
      .from(estimateLine)
      .where(and(eq(estimateLine.estimateId, e.id)));
    const mine = rows.filter((l) => ids.has(l.id));
    const drafts = await cellsFor(db, mine);
    wmap = await planWorkMap(db, drafts, mine, damages);
    cells = drafts.map((c) => ({
      part: c.part,
      process: c.process,
      lineIds: c.lineIds,
      done: false,
      who: null,
    }));
  }
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.partsSheet"
          crumbs={[
            { label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` },
            {
              label: `견적 ${e.docNo}`,
              href: `/repairs/${roId}/estimate/${eid}`,
            },
          ]}
          actions={
            <>
              <OrderSheetTabs base={`/repairs/${roId}/estimate/${eid}/worker`} now="parts" />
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
          <Link
            href={`/repairs/${roId}/estimate/${other.id}/worker/parts`}
            className="font-semibold text-[var(--accent)] underline"
          >
            {other.docNo}({other.rev}차)로 뽑기
          </Link>
        </p>
      )}
      <FitPaperBar />
      <PartsSheet
        paper
        e={e}
        damages={damages}
        car={carOf(e.vehicle)}
        cells={cells}
        wmap={wmap}
        marks={e.ro.marks ?? []}
        dueDate={wo?.dueDate ?? e.dueDate}
        orderNote={wo?.note ?? null}
        printedAt={seoulDateTime(new Date())}
        fromOrder={fromOrder}
      />
    </div>
  );
}
