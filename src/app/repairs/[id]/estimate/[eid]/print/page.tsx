// 법정 서식 [별지 제89호의3 서식] 자동차점검ㆍ정비견적서(자동차관리법 시행규칙, 2023.6.9. 개정) 그대로 인쇄한다.
import { redirectIfGone } from "../_gone";
// 차량·사업자 칸은 발급할 때 고정한 값(snapshot)을 쓴다. 하단 안내 문구는 서식 원문이다.
import { getDb } from "@/db/runtime";
import { getEstimate } from "@/modules/repair/estimate";
import { lineLabeler } from "@/modules/repair/item-link";
import { EstimateSheet } from "../../../../estimate-sheet";
import { requireUser } from "../../../../../_lib/session";
import { PageTitle } from "../../../../../_ui";
import { PrintButton } from "./print-button";
import { listDamage } from "@/modules/repair/service";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { carOf } from "@/modules/repair/body-map";
import { DamageSheet } from "../../../../damage-sheet";
import { FitPaperBar } from "../../../../../_fit-paper";
import { loadPolicy } from "@/modules/platform/policy";
import { ShareButton } from "../../../../../money/accounts/share-paper";

type Snap = { plateNo: string; carName: string; shop: unknown };

export default async function EstimatePrint({ params }: { params: Promise<{ id: string; eid: string }> }) {
  const { id: roId, eid } = await params;
  await requireUser();
  const db = await getDb();
  await redirectIfGone(db, roId, eid, "/print");
  const e = await getEstimate(db, eid);
  const used = new Set(e.lines.map((l) => l.damageId).filter(Boolean));
  const damages = (await listDamage(db, e.repairOrderId)).filter((d) => used.has(d.id));
  const s = e.snapshot as Partial<Snap>;
  const issued = !!e.issuedOn && !!s.shop;
  // 손상 부위도에서 위치·정도 감추기(설정 › 정책값, 대표 2026-12-04)
  const hideDetail = (await loadPolicy(db))["diagnosis.print_hide_detail"] === 1;

  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle
          help="repairs.estimatePrint"
          crumbs={[{ label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` }, { label: `견적 ${e.docNo}`, href: `/repairs/${roId}/estimate/${eid}` }]}
          actions={
            <>
              {issued && <PrintButton />}
              {/* 그림으로 공유·복사(휴대폰 공유 창, PC 복사 뒤 Ctrl+V) — 정비명세서와 같은 모양 */}
              {issued && <ShareButton fileName={`견적서_${e.docNo}_${s.plateNo ?? e.vehicle.plateNo}`} title={`견적서 ${e.docNo}`} />}
            </>
          }
        >
          견적서 인쇄 {e.docNo}
        </PageTitle>
        {!issued && <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">아직 발급하지 않은 견적입니다. 검토를 마치고 &lsquo;법정 견적서 발급&rsquo;을 누른 뒤 인쇄하세요.</p>}
      </div>
      {issued && (
        // 거래명세서 화면처럼(대표 2026-12-05): 메뉴가 보이는 보통 화면에 A4 종이, 위 가운데 화면 폭·한 장 맞춤
        <div id="share-root">
          <FitPaperBar />
          <EstimateSheet e={e} paper nos={Object.fromEntries(e.lines.map((l) => [l.id, lineLabeler(damages)(l)]))} />
          <DamageSheet damages={damages} car={carOf(e.vehicle)} docNo={e.docNo} plateNo={s.plateNo ?? e.vehicle.plateNo} carName={s.carName ?? ""} kind="estimate" hideDetail={hideDetail} paper detachSubs={subsByDamage(damages, e.lines, [e.vehicle.maker, e.vehicle.model, e.vehicle.trim, s.carName])} />
        </div>
      )}
    </div>
  );
}
