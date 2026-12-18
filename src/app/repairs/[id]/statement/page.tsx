// 법정 서식 [별지 제89호의2서식] 자동차점검ㆍ정비명세서(자동차관리법 시행규칙, 2025.2.14. 개정)를 인쇄한다.
// 차량·사업자·정비 내역은 발급할 때 고정한 값(snapshot)을 쓴다. 하단 안내는 서식의 안내 사항이다.
// [확인 필요] 표 배치는 서식 원문 글자에서 되살린 것이다. 실제 서식 PDF와 한 번 맞춰 본다.
import { getDb } from "@/db/runtime";
import { statementOf } from "@/modules/repair/inspect";
import { StatementSheet, type StatementSnap } from "../../statement-sheet";
import { requireUser } from "../../../_lib/session";
import { PageTitle } from "../../../_ui";
import { PrintButton } from "../estimate/[eid]/print/print-button";
import { and, eq } from "drizzle-orm";
import { estimate, estimateLine, repairOrder, vehicle, vehicleColor } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import { listDamage } from "@/modules/repair/service";
import { carOf } from "@/modules/repair/body-map";
import { DamageSheet } from "../../damage-sheet";
import { FitPaperBar } from "../../../_fit-paper";
import { loadPolicy } from "@/modules/platform/policy";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { backFrom } from "../../../_back-from";
import { ShareButton } from "../../../money/accounts/share-paper";

type Snap = StatementSnap;

export default async function StatementPrint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  // 매출처 원장·거래명세서에서 열면 돌아가기도 그 화면으로(대표 2026-12-05). 앱 안 회계 화면 주소만 받는다
  const from = backFrom(q.back);
  await requireUser();
  const db = await getDb();
  const st = await statementOf(db, id);
  // 손상 부위도: 승인해서 고친 진단 줄만(승인 안 한 부위는 빼고)
  const done = st ? await db.select({ damageId: estimateLine.damageId, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).innerJoin(estimate, eq(estimate.id, estimateLine.estimateId)).where(and(eq(estimate.repairOrderId, id), eq(estimateLine.approved, true))) : [];
  const fixed = new Set(done.map((x) => x.damageId).filter(Boolean));
  const damages = st ? (await listDamage(db, id)).filter((d) => fixed.has(d.id)) : [];
  // 경로에 수리 건 번호(대표 2026-12-17: '수리 건 RO-… › 정비명세서 인쇄'), 발급 전에도 읽는다
  const [ro] = await db.select({ vehicleId: repairOrder.vehicleId, docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, id));
  const [veh] = st && ro ? await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, ro.vehicleId)) : [];
  const s = (st?.snapshot ?? null) as Snap | null;
  // 손상 부위도에서 위치·정도 감추기(설정 › 정책값, 대표 2026-12-04)
  const hideDetail = (await loadPolicy(db))["diagnosis.print_hide_detail"] === 1;

  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.statement"
          crumbs={from ? [{ label: from.label, href: from.href }] : [{ label: ro?.docNo ? `수리 건 ${ro.docNo}` : "수리 건", href: `/repairs/${id}` }]}
          actions={
            <>
              {s && <PrintButton />}
              {/* 견적서처럼 그림으로 공유·복사(대표 2026-12-17) */}
              {s && <ShareButton fileName={`정비명세서_${st?.docNo ?? ""}_${s.plateNo}`} title={`정비명세서 ${st?.docNo ?? ""}`} />}
            </>
          }
        >
          정비명세서 인쇄 {st?.docNo ?? ""}
        </PageTitle>
        {!s && <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">아직 발급하지 않았습니다. 출고 화면에서 &lsquo;정비명세서 발급&rsquo;을 누르세요.</p>}
      </div>
      {st && s && (
        // 거래명세서 화면처럼(대표 2026-12-05): 메뉴가 보이는 보통 화면에 A4 종이, 위 가운데 화면 폭·한 장 맞춤
        <div id="share-root">
          <FitPaperBar />
          <StatementSheet st={st} s={s} paper />
          <DamageSheet damages={damages} car={carOf(veh)} docNo={st.docNo} plateNo={s.plateNo} carName={s.carName} kind="statement" hideDetail={hideDetail} paper detachSubs={subsByDamage(damages, done, [veh?.maker, veh?.model, veh?.trim, s.carName])} />
        </div>
      )}
    </div>
  );
}
