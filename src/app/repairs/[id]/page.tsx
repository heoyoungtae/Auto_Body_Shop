import { Plate } from "@/app/_plate";
import { loadWorkBasis } from "@/modules/repair/work-basis-store";
import { can } from "@/modules/auth/permissions";
import { PrintLink } from "../../_print-link";
import { NeedsView } from "../../_needs-view";
import Link from "@/app/_link";
import { ColorDot } from "@/app/_color-dot";
import { getDb } from "@/db/runtime";
import { INSURANCE_LABEL } from "@/modules/customer/rules";
import {
  VEHICLE_OPTIONS,
  type VehicleOption,
  modelText,
} from "@/modules/customer/generations";
import { getRepair, techbayGapsOf } from "@/modules/repair/service";
import { statementOf } from "@/modules/repair/inspect";
import { itemLabel, REQ_METHOD_LABEL } from "@/modules/partner/techbay-items";
import { circled, ZONE_KIND_LABEL } from "@/modules/repair/damage-text";
import { partName } from "@/modules/repair/rules";
import { freshFor, freshForMany } from "@/modules/platform/fresh";
import {
  fuelLabel,
  RO_STATUS_LABEL,
} from "@/modules/repair/rules";
import { loadPolicy } from "@/modules/platform/policy";
import { loadAppLook } from "@/modules/platform/app-look";
import { loadSubParts } from "@/modules/repair/sub-parts";
import { loadAliases } from "@/modules/repair/sub-names";
import { carOf, partLabel } from "@/modules/repair/body-map";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import {
  CheckGroup,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
  BareText,
} from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import {
  Badge,
  buttonClass,
  Card,
  ErrorBox,
  Notice,
  PageTitle,
  fmtTime,
} from "../../_ui";
import { ShowWhen } from "../../consults/show-when";
import { intakeAction, reopenAction, syncOrdersAction, techbayGapAction } from "../actions";
import { orderGapOf } from "@/modules/purchase/order-match";
import { BodyDiagram } from "../body-diagram";
import { Diagnosis } from "../diagnosis";
import { ItemLinkCard } from "../item-link-card";
import { ReworkCard } from "../rework-card";
import { PartsOutCard } from "../parts-out-card";
import { NoRepairCard } from "../no-repair-card";
import { loadNoRepairConfig, noRepairPreview } from "@/modules/repair/no-repair";
import { roStatusText } from "@/modules/repair/no-repair-rules";
import { partsOutView, receiverOptions } from "@/modules/repair/parts-out";
import { visitNo } from "@/modules/repair/parts-out-rules";
import { reworkView } from "@/modules/repair/rework-store";
import { warrantyLoss } from "@/modules/repair/rework-rules";
import { estimateLine as estimateLineT } from "@/db/schema";
import { eq as eqOp } from "drizzle-orm";
import { itemLinkOf } from "@/modules/repair/item-link-store";
import { damageTags } from "@/modules/repair/item-link";
import type { CheckedLine } from "@/modules/partner/techbay-items";
import { dropUnchangedRevisions, listAllEstimates, listEstimates } from "@/modules/repair/estimate";
import { estimateRoles } from "@/modules/repair/estimate-rules";
import { ESTIMATE_STATUS_LABEL } from "@/modules/repair/estimate-rules";
import { createEstimateAction, estimateAction } from "../actions";
import { IntakeCheck } from "../intake-check";
import { roProgress, workOrdersOfRo } from "@/modules/repair/work";
import { WO_STATUS_LABEL, processLabel } from "@/modules/repair/work-rules";
import { CarMap } from "../car-map";
import { WorkMapPanel } from "../work-map-panel";
import { roWorkMap } from "@/modules/repair/work-map-store";
import { PriorLegend, priorPins, progressFills, progressPins, ProgressLegend } from "../damage-map";
import { createWorkOrderAction, manualWorkOrderAction } from "../../work/actions";
import { PhotoSlots } from "../photo-slots";
import { CustomerPhotos } from "../customer-photos";
import { photoChoices } from "@/modules/carbook/service";
import { SignaturePad } from "../signature-pad";
import { claimOf } from "@/modules/repair/claims";
import { roSteps } from "@/modules/repair/steps";
import { RoSteps } from "../ro-steps";
import { CLAIM_STATUS_LABEL } from "@/modules/repair/claim-rules";
import { complaintsFor } from "@/modules/cs/service";
import { ordersOfRo } from "@/modules/purchase/order";
import { outsourceOfRo } from "@/modules/purchase/outsource";
import { usedOnRo } from "@/modules/purchase/stock";
import {
  OS_STATUS,
  OS_TONE,
  OUT_TYPES,
  PO_STATUS,
  PO_TONE,
  type OsStatus,
  type OutType,
  type PoStatus,
} from "@/modules/purchase/rules";
import { CP_STATUS } from "@/modules/cs/rules";
import { portalLinkStatus, portalOrderView } from "@/modules/partner/service";
import { reqPhotosOf } from "@/modules/partner/techbay-req-photos";
import { RequestPhotos } from "../../request-photos";
import { PortalLinkLine, PortalSteps } from "../../portal-orders/portal-steps";
import { josa } from "@/modules/platform/josa";

const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
const WARNING_LIGHTS = [
  "없음",
  "엔진 점검",
  "타이어 공기압",
  "에어백",
  "ABS·제동",
  "배터리·충전",
  "엔진오일 압력",
  "냉각수 온도",
];

// 항목·내용 한 줄(대표 2026-12-01 '항목과 내용 정돈'). 항목 칸은 가장 긴 이름(차대번호·색상)에 맞춘 폭, 내용은 같은 세로줄에서 시작한다.
// 휴대폰·좁은 패널에서도 짧은 항목은 한 줄로 둔다(위아래로 쌓으면 공간 낭비, 대표 2026-12-01). wide 는 긴 내용(요구)만: 항목 아래에 패널 폭을 다 쓴다
function Row({ k, wide, children }: { k: string; wide?: boolean; children: React.ReactNode }) {
  const empty = children == null || children === false || children === "";
  return (
    <div className={`grid gap-x-3 gap-y-1 py-1.5 ${wide ? "" : "grid-cols-[5.5rem_minmax(0,1fr)] items-baseline"}`}>
      <dt className={wide ? "text-xs font-medium text-[var(--muted)]" : "text-[var(--muted)]"}>{k}</dt>
      <dd className="min-w-0 break-keep [overflow-wrap:break-word]">{empty ? <span className="text-[var(--muted)]">—</span> : children}</dd>
    </div>
  );
}

export default async function RepairDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string; view?: string }>;
}) {
  const [{ id }, { error, notice, view: viewQ }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const db = await getDb();
  const wb = await loadWorkBasis(db);
  // 바꾼 것 없이 남은 변경 견적(견적 고치기만 누르고 나감)은 지우고 앞 승인대로 돌아간다(대표 2026-12-02)
  const dropped = can(user, "estimate.write") ? await dropUnchangedRevisions(db, user.id, id) : [];
  const r = await getRepair(db, id);
  // 출고 대기·출고한 건: 정비명세서 인쇄 단추(대표 2026-12-02 "출고대기에서 내역서를 출력할 수 있어야")
  const stmt = r.status === "ready" || r.status === "delivered" ? await statementOf(db, id) : null;
  const [estimates, allEstimates, wos, claim, cps, pos, oss, used] = await Promise.all([
    listEstimates(db, id),
    listAllEstimates(db, id),
    workOrdersOfRo(db, id),
    claimOf(db, id),
    complaintsFor(db, id),
    ordersOfRo(db, id),
    outsourceOfRo(db, id),
    usedOnRo(db, id),
  ]);
  const [policy, subExtras, prog, look, wmap] = await Promise.all([loadPolicy(db, seoulDate()), loadSubParts(db), wos.length ? roProgress(db, id, r.damages.map((d) => d.id)) : null, loadAppLook(db), wos.length ? roWorkMap(db, id, r.damages) : null]);
  // 업체 주문 앱(테크베이 등)으로 들어온 주문: 그쪽 앱에 등록할 진행 상태
  const portal = await portalOrderView(db, { consultationId: r.consultationId });
  const portalLink = portal ? await portalLinkStatus(db, portal.o.platform) : null;
  // 테크베이 판금·도장 요청 중 진단에 빠진 줄(대표 질문 2026-12-01 "요구 3건인데 진단 1건")
  const tbGaps = portal && r.status !== "intake" ? await techbayGapsOf(db, r.id) : [];
  // 요청 항목 번호 사슬(대표 2026-12-06): 테크베이 차만
  const isTb = portal?.o.platform === "techbay";
  const linkAll = isTb && r.status !== "intake" ? await itemLinkOf(db, r.id) : null;
  // '작업이 끝나지 않았습니다'는 출고 때 볼 것: 작업 중인 차에는 띄우지 않는다(대표 2026-12-06)
  const link = linkAll && { ...linkAll, issues: ["ready", "delivered"].includes(r.status) ? linkAll.issues : linkAll.issues.filter((i) => i.at !== "release") };
  const reqPick = isTb ? (((portal?.o.checked as { lines?: CheckedLine[] } | null)?.lines ?? []).map((l) => ({ no: l.no, text: l.text }))) : undefined;
  const dmgTags = Object.fromEntries(damageTags(r.damages, !!isTb));
  // 보증 재작업(대표 2026-12-07): 정했거나 재접수로 보이는 차만 패널이 나온다
  const rw = !["cancelled"].includes(r.status) ? await reworkView(db, r.id) : null;
  const rwLines = rw && estimates[0] ? await db.select().from(estimateLineT).where(eqOp(estimateLineT.estimateId, estimates[0].id)) : [];
  const rwDamages = [...r.damages].sort((a, b) => a.seq - b.seq).map((d) => ({ id: d.id, label: `${d.seq}. ${dmgTags[d.id] ? `${dmgTags[d.id]} ` : ""}${partLabel(d.part)}${d.subPart ? ` ${d.subPart}` : ""}` }));
  // 부품대기 출고·재입고(대표 2026-12-07): 테크베이 차가 작업 중일 때, 또는 한 번이라도 나갔다 온 차
  const po = r.status !== "delivered" && r.status !== "cancelled" && (r.partsOut.length > 0 || r.status === "working") ? await partsOutView(db, r.id) : null;
  const canWrite = can(user, "repair.write");
  // 내 차 수첩(고객용)에서 보일 사진
  const custPhotos = await photoChoices(db, r.id);
  const canDiagnose = can(user, "diag.write");
  const canConfirm = can(user, "diag.confirm");
  const open = r.status === "intake" && canWrite;
  // 진행 막대에서 단계를 눌러 연 '그 단계 화면'(대표 요청 2026-12-01). 따로 된 화면이 없는 단계는
  // 이 수리 건 화면에서 그 단계 칸만 모아 보여 준다
  const VIEWS = { intake: "입고 점검", diag: "진단", estimate: "견적·승인", work: "작업" } as const;
  const view = !open && viewQ && viewQ in VIEWS ? (viewQ as keyof typeof VIEWS) : undefined;
  const show = (k: keyof typeof VIEWS) => !view || view === k;
  const v = r.vehicle;
  const c = r.consult;
  // 차량 기록의 주행거리가 이 수리 건에서 넣은 값이면 비교 대상이 아니다
  const lastMileage =
    r.mileage != null && v.mileage === r.mileage ? null : v.mileage;
  const minPhotos = Math.min(policy["intake.min_photos"], 8);
  // 설정 › 정책값 '입고 고객 서명 생략'(기본 켜짐=생략). 끄면 서명란이 나타난다
  const signSkip = policy["intake.sign_skip"] === 1;
  const autoWo = policy["simple.work_order_auto"] === 1;
  const agreeOne = policy["simple.intake_agree_one"] === 1;
  const photoSlots = r.photos.map((p) => p.slot);
  // 입고 사진은 방문마다 따로(부품대기 재입고면 2차·3차…, 대표 2026-12-07). photos는 처음 입고
  const photosOf = (n: number) => r.photos.filter((p) => p.visit === n).map((p) => ({ id: p.id, slot: p.slot, path: p.path }));
  const photos = photosOf(1);
  const visits = visitNo(r.partsOut);

  const fromConsult = (
    <Card title="상담에서 불러온 값" help={{ kind: "panel", id: "ro.from" }}>
      <dl className="-my-1.5 divide-y divide-[var(--line)] text-sm">
        <Row k="손상">
          {[c.damageTypes.join(", "), c.damageParts]
            .filter(Boolean)
            .join(" · ")}
        </Row>
        {/* 짧은 네 줄은 패널이 넓으면 2열(대표 2026-12-07 "공간 좀 줄여보자") */}
        <div className="@container">
          <div className="grid gap-x-6 @md:grid-cols-2 [&>div:nth-child(n+2)]:border-t [&>div]:border-[var(--line)] @md:[&>div:nth-child(2)]:border-t-0!">
            <Row k="경위">{c.cause}</Row>
            <Row k="예비 판단">
              {(c.methods.length > 0 || c.structural) && (
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {c.methods.length > 0 && <span>{c.methods.join(", ")}</span>}
                  {c.structural && <Badge tone="warn">구조물 손상 의심</Badge>}
                </span>
              )}
            </Row>
            <Row k="보험">
              {[
                INSURANCE_LABEL[r.insurance as keyof typeof INSURANCE_LABEL],
                r.insurer,
                r.claimNo && `접수 ${r.claimNo}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Row>
            <Row k="부품·대차">
              {[c.partsPref, c.rental && "대차 필요"].filter(Boolean).join(" · ")}
            </Row>
          </div>
        </div>
        <Row k="요구" wide>{c.needs?.trim() ? <NeedsView text={c.needs} /> : null}</Row>
        <Row k="희망 납기">{c.wantDate}</Row>
      </dl>
    </Card>
  );

  // 진행 막대의 '다음' 단추: 다른 화면에서 할 일만(같은 화면에서 할 일은 아래 패널에 있다)
  const lastEstimate = estimates[0]; // 최근 차수가 먼저 옴
  const estRoles = estimateRoles(allEstimates);
  const openWo = wos.find((w) => w.status !== "done") ?? wos[0];
  const nextStep =
    r.status === "estimating" && lastEstimate
      ? { label: "견적", href: `/repairs/${r.id}/estimate/${lastEstimate.id}` }
      : r.status === "working" && openWo
        ? { label: "작업 공정", href: `/work/${openWo.id}` }
        : r.status === "inspecting"
          ? { label: "최종 검사", href: `/repairs/${r.id}/inspect` }
          : r.status === "ready"
            ? { label: "출고", href: `/repairs/${r.id}/delivery` }
            : r.status === "delivered" && r.insurance !== "self" && claim?.status !== "paid"
              ? { label: "보험 청구", href: `/repairs/${r.id}/claim` }
              : undefined;

  // 진행 막대의 끝난 단계를 누르면 그 단계 화면으로 간다(대표 요청 2026-12-01).
  // 상담·견적·작업 지시서·검사·출고·청구는 제 화면이 있고, 입고 점검·진단은 그 칸만 모은 화면(?view=)을 연다
  const base = `/repairs/${r.id}`;
  const stepLinks: Record<string, string | undefined> = {
    consult: `/consults/${c.id}`,
    intake: open ? base : `${base}?view=intake`,
    diag: r.status !== "intake" ? `${base}?view=diag` : undefined,
    estimate: lastEstimate ? `${base}/estimate/${lastEstimate.id}` : `${base}?view=estimate`,
    work: wos.length === 1 ? `/work/${wos[0].id}` : `${base}?view=work`,
    inspect: `${base}/inspect`,
    delivery: `${base}/delivery`,
    claim: `${base}/claim`,
  };

  const canOrder = can(user, "purchase.order") && ["working", "inspecting", "estimating"].includes(r.status);
  const canUse = can(user, "stock.use") && ["working", "inspecting"].includes(r.status);
  // 승인 견적과 발주가 어긋난 채 남은 건(견적 승인 때 맞추기가 생기기 전 승인 등): '견적대로 발주 맞추기'(대표 2026-12-17)
  const orderGap = !view && can(user, "purchase.order") && !r.noRepair && !["intake", "cancelled"].includes(r.status) ? await orderGapOf(db, r.id) : null;
  // 단추는 짧은 이름으로 한 줄에(오른쪽 칸 폭에서도 줄바꿈 없이). 기록이 없으면 '없음' 문구 대신 단추만 보인다
  const purchaseBtn = "inline-flex min-h-9 flex-1 items-center justify-center whitespace-nowrap rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-sm font-medium hover:bg-[var(--surface-2)]";
  // 부품대기 출고는 부품·자재·외주 아래, 처음 접힘(대표 2026-12-07)
  const partsOutPanel = !view && po ? <PartsOutCard roId={r.id} v={po} canEdit={can(user, "repair.write")} techbay={!!isTb} receivers={po.cur ? [] : await receiverOptions(db, r.id)} /> : null;
  // 수리 없이 출고(대표 2026-12-10): 출고 전이면 언제든(처음 접힘), 한 뒤에는 기록·상품화 앱 특이사항
  const nrPre = !view && !r.noRepair && !["delivered", "cancelled", "ready"].includes(r.status) && canWrite ? await noRepairPreview(db, r.id) : null;
  const noRepairPanel = r.noRepair ? (
    <NoRepairCard roId={r.id} done={r.noRepair} reasons={[]} started={[]} sentPos={[]} techbay={!!isTb} canEdit={canWrite} />
  ) : nrPre && !nrPre.block ? (
    <NoRepairCard roId={r.id} done={null} reasons={(await loadNoRepairConfig(db)).reasons} started={nrPre.started} sentPos={nrPre.sentPos} techbay={!!isTb} canEdit={canWrite} />
  ) : null;
  const purchasePanel = (!view && (pos.length > 0 ||
              oss.length > 0 ||
              used.length > 0 ||
              (["working", "inspecting"].includes(r.status) &&
                (can(user, "purchase.order") || can(user, "stock.use")))) && (
              <Card
                title="부품·자재·외주"
                help={{ kind: "panel", id: "ro.purchase" }}
              >
                {(pos.length > 0 || oss.length > 0 || used.length > 0) ? (
                <ul className="-my-2 divide-y divide-[var(--line)] text-sm">
                  {pos.map((o) => (
                    <li
                      key={o.id}
                      className="flex flex-wrap items-center gap-2 py-2"
                    >
                      <Link
                        href={`/purchases/${o.id}`}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        {o.docNo}
                      </Link>
                      <span>부품 발주</span>
                      <Badge tone={PO_TONE[o.status as PoStatus]}>
                        {PO_STATUS[o.status as PoStatus]}
                      </Badge>
                      {(o.replyDueOn ?? o.dueOn) && (
                        <span className="ml-auto">
                          도착 {o.replyDueOn ?? o.dueOn}
                        </span>
                      )}
                    </li>
                  ))}
                  {oss.map((j) => (
                    <li
                      key={j.id}
                      className="flex flex-wrap items-center gap-2 py-2"
                    >
                      <Link
                        href={`/outsource/${j.id}`}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        {j.docNo}
                      </Link>
                      <span>
                        외주 {OUT_TYPES[j.workType as OutType]} ·{" "}
                        {j.supplierName}
                      </span>
                      <Badge tone={OS_TONE[j.status as OsStatus]}>
                        {OS_STATUS[j.status as OsStatus]}
                      </Badge>
                      <span className="ml-auto">납기 {j.dueOn}</span>
                    </li>
                  ))}
                  {used.length > 0 && (
                    <li className="py-2 text-xs text-[var(--muted)]">
                      쓴 자재:{" "}
                      {used
                        .map((u) => `${u.name} ${-u.m.qty}${u.unit}`)
                        .join(", ")}
                    </li>
                  )}
                </ul>
                ) : canOrder || canUse ? null : (
                  <p className="text-sm text-[var(--muted)]">아직 발주·외주·자재 기록이 없습니다.</p>
                )}
                {orderGap && (
                  <form action={syncOrdersAction} className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
                    <input type="hidden" name="id" value={r.id} />
                    <span className="min-w-0 flex-1">
                      견적 {orderGap.docNo}{josa(orderGap.docNo, "와")} 발주가 다릅니다.
                      {orderGap.add.length > 0 && <> 발주 안 됨: {orderGap.add.join(", ")}.</>}
                      {orderGap.drop.length > 0 && <> 견적에 없음: {orderGap.drop.join(", ")}.</>}
                    </span>
                    <button
                      className="whitespace-nowrap rounded-md bg-[var(--accent)] px-3 py-1.5 font-medium text-white"
                      data-confirm={`견적 ${orderGap.docNo}대로 발주를 맞출까요? 발주 안 된 부품은 발주서(작성 중)를 만들고, 견적에 없는 부품은 안 받은 것은 발주서에서 빼고 받은 것은 반품 전표(작성 중)를 만듭니다.`}
                    >
                      견적대로 발주 맞추기
                    </button>
                  </form>
                )}
                {(canOrder || canUse) && (
                  <div className={`flex gap-2 ${pos.length > 0 || oss.length > 0 || used.length > 0 ? "mt-3" : ""}`}>
                    {canOrder && (
                      <>
                        <Link href={`/purchases/new?ro=${r.id}`} className={purchaseBtn} title="이 수리 건 부품 발주 더하기">
                          + 부품 발주
                        </Link>
                        <Link href={`/outsource/new?ro=${r.id}`} className={purchaseBtn} title="이 수리 건 외주 의뢰">
                          + 외주 의뢰
                        </Link>
                      </>
                    )}
                    {canUse && (
                      <Link href={`/stock/use?ro=${r.id}`} className={purchaseBtn} title="이 수리 건에 쓴 자재 등록">
                        + 자재 사용
                      </Link>
                    )}
                  </div>
                )}
                
              </Card>
            ));
  // 마지막 차수(가장 큰 차수) 견적
  const lastAll = allEstimates.reduce<(typeof allEstimates)[number] | null>((a, e) => (!a || e.rev > a.rev ? e : a), null);
  const anyNewEst = canWrite && !!lastAll && (lastAll.status === "accepted" || lastAll.status === "partial") && (r.status === "working" || r.status === "estimating");
  const estimatePanel = (show("estimate") && (r.status === "estimating" || estimates.length > 0 || view === "estimate") && (
              <div id="estimates" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40">
              <Card title="견적" help={{ kind: "panel", id: "ro.estimates" }}>
                {allEstimates.length ? (
                  <ul className="-my-2 divide-y divide-[var(--line)] text-sm">
                    {allEstimates.map((e) => {
                      const role = estRoles[e.id];
                      const newEst = anyNewEst && e.id === lastAll?.id;
                      return (
                        <li
                          key={e.id}
                          className={`flex flex-wrap items-center gap-2 py-2 ${role === "archived" ? "text-[var(--muted)]" : ""}`}
                        >
                          <Link
                            href={`/repairs/${r.id}/estimate/${e.id}`}
                            className={`font-medium hover:underline ${role === "archived" ? "text-[var(--muted)]" : "text-[var(--accent)]"}`}
                          >
                            {e.docNo}
                          </Link>
                          <span>{e.rev}차</span>
                          {role === "archived" ? (
                            <Badge tone="neutral">보관됨(새 차수로 바뀜)</Badge>
                          ) : (
                            <Badge tone={e.status === "draft" ? "warn" : e.status === "declined" ? "neutral" : "accent"}>
                              {ESTIMATE_STATUS_LABEL[e.status]}
                            </Badge>
                          )}
                          {role === "current" && <Badge tone="ok">{e.status === "accepted" || e.status === "partial" ? "지금 유효 · 작업 근거" : "지금 견적"}</Badge>}
                          {role === "change" && <Badge tone="warn">변경 견적 · 고객 승인 전</Badge>}
                          {/* 금액은 모든 줄 같은 세로 줄(대표 2026-12-10 "금액 줄 맞춰", "앞으로 맞추라"), 새 견적은 맨 오른쪽 끝 — 승인 끝난 마지막 견적 줄에만.
                              어느 줄이든 새 견적이 있으면 다른 줄도 같은 폭 빈칸을 두어 금액이 한 줄로 선다 */}
                          <span className="ml-auto tabular-nums">{e.totalWon.toLocaleString("ko-KR")}원</span>
                          {anyNewEst && (
                            <span className="flex w-20 justify-end">
                              {newEst && (
                                <form action={estimateAction}>
                                  <input type="hidden" name="roId" value={r.id} />
                                  <input type="hidden" name="estimateId" value={e.id} />
                                  <input type="hidden" name="intent" value="revise" />
                                  <SubmitButton small>새 견적</SubmitButton>
                                </form>
                              )}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-[var(--muted)]">
                    아직 견적이 없습니다. 진단과 공임 기준표로 항목을 채워
                    시작합니다.
                  </p>
                )}
                {r.status === "estimating" &&
                  canWrite &&
                  !allEstimates.length && (
                    <form action={createEstimateAction} className="mt-3">
                      <input type="hidden" name="id" value={r.id} />
                      <SubmitButton>견적 쓰기</SubmitButton>
                    </form>
                  )}
              </Card>
              </div>
            ));

  return (
    <div>
      <PageTitle
        help="repairs.detail" std="F-02-01 입고 점검표"
        sub={
          <>
            입고 {fmtTime(r.inAt)} · 담당{" "}
            {r.advisor ?? "—"} ·{" "}
            <Link href={`/consults/${c.id}`} className="text-[var(--accent)]">
              {c.docNo}
            </Link>
            에서 불러옴
          </>
        }
        actions={
          <span className="flex items-center gap-3">
            <Link
              href={`/tasks/new?${new URLSearchParams({ refType: "repair_order", refId: r.id, refLabel: `${r.docNo} ${v.plateNo}` }).toString()}`}
              className="text-sm text-[var(--accent)]"
            >
              업무지시
            </Link>
            {policy["repair.erase_test_button"] === 1 && can(user, "repair.erase_test") && r.status !== "delivered" && (
              <Link href={`/repairs/${r.id}/erase`} className="text-sm text-[var(--muted)]" title="시험 삼아 넣은 수리 건을 상담·견적·사진까지 지웁니다(대표만)">
                시험 입력 지우기
              </Link>
            )}
            <Badge tone={r.status === "intake" ? "warn" : "accent"}>
              {roStatusText(r.status, r.noRepair, RO_STATUS_LABEL)}
            </Badge>
          </span>
        }
      >
        {view ? `${VIEWS[view]} — ${r.docNo}` : `수리 건 ${r.docNo}`}
      </PageTitle>
      <RoSteps steps={roSteps(r.status, r.insurance !== "self", claim?.status === "paid")} next={nextStep} links={stepLinks} who={`${r.docNo} · ${r.customer.name} · ${v.plateNo}`} />
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      {dropped.map((d) => (
        <Notice key={d.docNo}>
          바꾼 것 없이 남아 있던 변경 견적 {d.docNo}{josa(d.docNo, "을")} 지웠습니다. {d.base.docNo}({d.base.rev}차) 승인대로 {d.resumed === "inspecting" ? "검사합니다" : "작업합니다"}.
        </Notice>
      ))}
      {view && (
        <p className="text-sm">
          <Link href={base} className="text-[var(--accent)] hover:underline">
            ← 수리 건 {r.docNo} 전체 보기
          </Link>
          <span className="text-[var(--muted)]"> · 지금은 &lsquo;{VIEWS[view]}&rsquo; 단계 내용만 보입니다.</span>
        </p>
      )}

      <p className="mt-3 text-sm">
        <Link
          href={`/customers/${r.customer.id}`}
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          {r.customer.name}
        </Link>{" "}
        <span className="text-[var(--muted)]">
          {r.customer.phone ?? "연락처 없음"}
        </span>{" "}
        · <b><Plate v={v.plateNo} /></b>{" "}
        {[
          v.maker,
          modelText(v.model, v.generation),
          v.trim,
          v.year && `${v.year}년식`,
        ]
          .filter(Boolean)
          .join(" · ")}
        {v.options?.length ? (
          <span className="text-[var(--muted)]">
            {" "}
            ·{" "}
            {v.options
              .map((o) => VEHICLE_OPTIONS[o as VehicleOption] ?? o)
              .join(", ")}
          </span>
        ) : null}
      </p>

      {open ? (
        <AssistForm
          id={`ro-${r.id}`}
          action={intakeAction}
          fresh={await freshFor(db, "repair.intake", r.id)}
          className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start"
        >
          <input type="hidden" name="id" value={r.id} />
          <div className="space-y-4 xl:col-span-2">
            <Card title="차량 상태" help={{ kind: "panel", id: "ro.vehicle" }}>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                <NumberField
                  help="ro.mileage"
                  name="mileage"
                  unit="km"
                  min={lastMileage ?? 0}
                  max={2000000}
                  // 처음에는 차량 기록의 지금 주행거리를 넣어 둔다(대표 2026-12-01). 계기판과 다르면 고친다
                  defaultValue={r.mileage ?? lastMileage ?? undefined}
                  from={r.mileage == null && lastMileage != null ? "차량 기록" : undefined}
                  current={lastMileage ?? undefined}
                  // 빈 칸에 도움말 예시 숫자(45210)가 진짜 값처럼 보여 헷갈림(대표 2026-12-08)
                  placeholder="계기판 ODO 숫자"
                  required
                />
                <TextField
                  help="ro.warningLights"
                  name="warningLights"
                  defaultValue={r.warningLights ?? ""}
                  suggestions={WARNING_LIGHTS.map((w) => ({ value: w }))}
                />
                <TextField
                  help="veh.vin"
                  name="vin"
                  defaultValue={v.vin ?? ""}
                  from={v.vin ? "차량 기록" : undefined}
                />
                <TextField
                  help="veh.color"
                  name="colorCode"
                  defaultValue={v.colorCode ?? ""}
                  from={v.colorCode ? "차량 기록" : undefined}
                />
              </div>
              <div className="mt-4">
                <CheckGroup
                  help="ro.bodyNotes"
                  name="bodyNotes"
                  options={opts([...new Set([...wb.bodyNotes, ...r.bodyNotes])])}
                  defaultChecked={r.bodyNotes}
                />
              </div>
              {/* 수리 사양은 차마다 처음 입고 때 한 번 확인(대표 2026-12-21 3단계). 테크베이 차는 지금처럼 묻지 않음.
                  이 입고에서 확인한 것이면(중간 저장 뒤) 서명 전까지 계속 보여 고칠 수 있게 */}
              {!isTb && (!v.optionsCheckedAt || v.optionsCheckedAt >= r.inAt) && (
                <div className="mt-4">
                  <input type="hidden" name="vehOptionsShown" value="1" />
                  <CheckGroup
                    help="ro.vehOptions"
                    name="vehOptions"
                    options={Object.entries(VEHICLE_OPTIONS).map(([value, label]) => ({ value, label }))}
                    defaultChecked={v.options ?? []}
                  />
                </div>
              )}
            </Card>
            {/* 입고 점검 중에는 찍는 곳이라 늘 펼친 채로 시작(회사 처음 값의 '접음'은 끝난 기록에만) */}
            <Card title="입고 사진" help={{ kind: "panel", id: "ro.photos" }} fold="open">
              <PhotoSlots roId={r.id} photos={photos} minPhotos={minPhotos} bulk={policy["simple.photo_bulk"] === 1} />
            </Card>
            <Card title="차체 도면" help={{ kind: "panel", id: "ro.diagram" }}>
              <BodyDiagram initial={r.marks} car={carOf(v)} />
            </Card>
            <Card title="실내·열쇠" help={{ kind: "panel", id: "ro.inside" }}>
              <div className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <CheckGroup
                      help="ro.valuablesNone"
                      name="valuablesNone"
                      options={[
                        { value: "1", label: "남긴 물품 없음(고객과 확인)" },
                      ]}
                      defaultChecked={r.valuablesNone ? ["1"] : []}
                    />
                    <TextAreaField
                      help="ro.valuables"
                      name="valuables"
                      rows={2}
                      defaultValue={r.valuables ?? undefined}
                    />
                  </div>
                  <CheckGroup
                    help="ro.devices"
                    name="devices"
                    options={opts([...new Set([...wb.devices, ...r.devices])])}
                    defaultChecked={r.devices}
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
                  <NumberField
                    help="ro.keyCount"
                    name="keyCount"
                    unit="개"
                    min={1}
                    max={9}
                    defaultValue={r.keyCount ?? 1}
                    required
                  />
                  <TextField
                    help="ro.keyTag"
                    name="keyTag"
                    defaultValue={r.keyTag ?? r.docNo}
                  />
                  <TextField
                    help="ro.parkSpot"
                    name="parkSpot"
                    defaultValue={r.parkSpot ?? ""}
                  />
                  <CheckGroup
                    help="ro.coversOn"
                    name="coversOn"
                    options={[
                      { value: "1", label: "시트·핸들·바닥 커버 씌움" },
                    ]}
                    defaultChecked={r.coversOn ? ["1"] : []}
                  />
                </div>
                <ShowWhen
                  field="arrival"
                  initial={r.delivered ? "driver" : "customer"}
                  cases={{
                    driver: (
                      <TextField
                        help="ro.driverName"
                        name="driverName"
                        defaultValue={r.driverName ?? ""}
                        required
                      />
                    ),
                  }}
                >
                  <SelectField
                    help="ro.arrival"
                    name="arrival"
                    defaultValue={r.delivered ? "driver" : "customer"}
                    options={[
                      { value: "customer", label: "고객이 직접 가져옴" },
                      { value: "driver", label: "탁송(기사와 점검)" },
                    ]}
                  />
                </ShowWhen>
                <TextAreaField
                  help="ro.note"
                  name="intakeNote"
                  rows={2}
                  defaultValue={r.intakeNote ?? undefined}
                />
              </div>
            </Card>
          </div>
          {/* PC 오른쪽 칸: 진행 막대 아래에 붙는다. 칸이 화면보다 길면(긴 요구 메모 등) 칸 안에서 내려 보게 해, 아래 내용이 화면 밖에 묻히지 않게 한다 */}
          <div className="space-y-4 xl:sticky xl:top-[9rem] xl:-m-1 xl:max-h-[calc(100vh-9.5rem)] xl:overflow-y-auto xl:overscroll-contain xl:p-1">
            <Card
              title="고객 확인·서명"
              help={{ kind: "panel", id: "ro.sign" }}
            >
              <div className="space-y-4">
                <CheckGroup
                  help="ro.agree"
                  name="agree"
                  options={
                    // 간소화 '입고 확인·이동 동의 한 체크'면 두 동의를 한 칸으로 받는다
                    agreeOne
                      ? [{ value: "both", label: "점검 내용(사진·도면·계기판·물품)을 확인했고, 작업상 차량 이동·시험 주행에 동의합니다" }]
                      : [
                          {
                            value: "checked",
                            label: "점검 내용(사진·도면·계기판·물품)을 확인했습니다",
                          },
                          {
                            value: "move",
                            label: "작업상 차량 이동·시험 주행에 동의합니다",
                          },
                        ]
                  }
                  defaultChecked={
                    agreeOne
                      ? r.agreeChecked && r.agreeMove
                        ? ["both"]
                        : []
                      : [
                          ...(r.agreeChecked ? ["checked"] : []),
                          ...(r.agreeMove ? ["move"] : []),
                        ]
                  }
                />
                {!r.consent.required && (
                  <CheckGroup
                    help="ro.consentNow"
                    name="consentNow"
                    options={[
                      {
                        value: "1",
                        label: "개인정보 수집·이용 필수 동의를 받았습니다",
                      },
                    ]}
                  />
                )}
                {!signSkip && (
                  <>
                    <TextField
                      help="ro.signerName"
                      name="signerName"
                      defaultValue={r.signerName ?? r.customer.name}
                    />
                    <SignaturePad />
                  </>
                )}
                <IntakeCheck
                  photoSlots={photoSlots}
                  minPhotos={minPhotos}
                  consentOk={r.consent.required}
                  lastMileage={lastMileage}
                  signSkip={signSkip}
                />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="intent" value="sign">
                    {signSkip ? "점검 마치기" : "서명 받고 점검 마치기"}
                  </SubmitButton>
                  <SubmitButton
                    name="intent"
                    value="save"
                    variant="secondary"
                    noValidate
                  >
                    중간 저장
                  </SubmitButton>
                </div>
              </div>
            </Card>
            {fromConsult}
          </div>
        </AssistForm>
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start">
          <div className="space-y-4 xl:col-span-2">
            {!view && portal && (
              <div id="portal" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40">
                <Card title={`업체 주문 앱 — ${portal.platformLabel}`} help={{ kind: "panel", id: "ro.portal" }}>
                  <div className="space-y-2 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <span>
                        {portal.customerName} 주문 <b>{portal.o.extNo ?? portal.o.extId}</b>
                      </span>
                      {portal.o.platform === "techbay" ? (portal.todo.length > 0 ? <Badge tone="warn">입고완료 다시 보내야 함</Badge> : null) : portal.todo.length > 0 ? <Badge tone="warn">그쪽 앱에 등록할 것 {portal.todo.length}단계</Badge> : <Badge tone="ok">등록할 것 없음</Badge>}
                      {portalLink && <PortalLinkLine link={portalLink} techbay={portal.o.platform === "techbay"} />}
                      {portal.o.checked && (() => {
                        // 대표 2026-12-06 "설명은 ?": 풀이 문장 대신 칩, 줄 수 풀이는 마우스 올림(title)
                        const ls = (portal.o.checked.lines ?? []) as { skip?: boolean; items?: unknown[] }[];
                        const dmg = ls.filter((l) => !l.skip && l.items?.length).length;
                        return (
                          <span className="text-xs" title={`작업 항목 ${ls.length}줄 = 손상 부위 ${dmg} + 기타 요구 ${ls.length - dmg}`}>
                            <Badge tone="ok">작업 내용 확인 {seoulDateTime(portal.o.checked.at).slice(5, 10)} · {ls.length}줄</Badge>
                          </span>
                        );
                      })()}
                    </p>
                    {portal.note && <p className="whitespace-pre-line text-xs text-[var(--muted)]">{portal.note}</p>}
                    {portal.o.platform === "techbay" && reqPhotosOf(portal.o.payload).length > 0 && (
                      <div>
                        <p className="mb-1 text-xs font-semibold">요청 사진</p>
                        <RequestPhotos groups={reqPhotosOf(portal.o.payload)} />
                      </div>
                    )}
                    {can(user, "portal.order") ? <PortalSteps v={portal} back={`/repairs/${r.id}#portal`} /> : null}
                  </div>
                </Card>
              </div>
            )}
            {!view && r.insurance !== "self" && (
              <Card title="보험 청구" help={{ kind: "panel", id: "ro.claim" }}>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <Badge
                    tone={
                      claim?.status === "paid"
                        ? "ok"
                        : claim
                          ? "accent"
                          : "warn"
                    }
                  >
                    {CLAIM_STATUS_LABEL[claim?.status ?? "none"]}
                  </Badge>
                  {claim && (
                    <span>
                      {claim.docNo} · {claim.insurer} {claim.claimNo} ·
                      자기부담금 {claim.deductibleWon.toLocaleString("ko-KR")}원
                    </span>
                  )}
                  <Link
                    href={`/repairs/${r.id}/claim`}
                    className={buttonClass(claim ? "secondary" : "primary")}
                  >
                    {claim ? "청구 화면" : "접수 정보 확인하기"}
                  </Link>
                </div>
              </Card>
            )}
            {!view && (r.status === "inspecting" ||
              r.status === "ready" ||
              r.status === "delivered") && (
              <Card title="검사·출고" help={{ kind: "panel", id: "ro.qc" }}>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/repairs/${r.id}/inspect`}
                    className={buttonClass(
                      r.status === "inspecting" ? "primary" : "secondary",
                    )}
                  >
                    최종 검사{r.status === "inspecting" ? " 하기" : " 기록"}
                  </Link>
                  {r.status !== "inspecting" && (
                    <Link
                      href={`/repairs/${r.id}/delivery`}
                      className={buttonClass(
                        r.status === "ready" ? "primary" : "secondary",
                      )}
                    >
                      {r.status === "ready" ? "출고하기" : "출고 기록"}
                    </Link>
                  )}
                  {stmt ? (
                    <PrintLink href={`/repairs/${r.id}/statement`} variant="secondary">정비명세서 인쇄</PrintLink>
                  ) : (
                    r.status === "ready" && (
                      <Link href={`/repairs/${r.id}/delivery`} className={buttonClass("secondary")}>
                        정비명세서 발급·인쇄
                      </Link>
                    )
                  )}
                  {can(user, "money.view") && (
                    <Link
                      href={`/money/ro/${r.id}`}
                      className={buttonClass("secondary")}
                    >
                      수납
                    </Link>
                  )}
                  {r.status === "delivered" && (
                    <Link
                      href={`/complaints/new?ro=${r.id}`}
                      className={buttonClass("secondary")}
                    >
                      불만·보증 접수
                    </Link>
                  )}
                </div>
                {cps.length > 0 && (
                  <p className="mt-2 text-sm">
                    불만·보증:{" "}
                    {cps.map((x) => (
                      <Link
                        key={x.id}
                        href={`/complaints/${x.id}`}
                        className="mr-2 text-[var(--accent)]"
                      >
                        {x.docNo}(
                        {CP_STATUS[x.status as keyof typeof CP_STATUS]})
                      </Link>
                    ))}
                  </p>
                )}
              </Card>
            )}
            {rw && r.status !== "delivered" && (
              <ReworkCard
                roId={r.id}
                v={rw}
                lines={rwLines}
                estimateNo={estimates[0]?.docNo ?? null}
                damages={rw.rework ? rwDamages : []}
                canEdit={can(user, "repair.write") || can(user, "consult.write")}
                canClear={can(user, "diag.confirm")}
                loss={warrantyLoss(rwLines)}
              />
            )}
            {show("work") && (r.status === "working" || wos.length > 0 || view === "work") && (
              <div id="work" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40">
                <Card title="작업" help={{ kind: "panel", id: "ro.work" }}>
                  {wos.length ? (
                    <ul className="divide-y divide-[var(--line)] text-sm">
                      {wos.map((w) => (
                        <li
                          key={w.id}
                          className="flex flex-wrap items-center gap-2 py-2"
                        >
                          <Link
                            href={`/work/${w.id}`}
                            className="font-medium text-[var(--accent)] hover:underline"
                          >
                            {w.docNo}
                          </Link>
                          <Badge tone={w.status === "done" ? "ok" : "accent"}>
                            {WO_STATUS_LABEL[w.status]}
                          </Badge>
                          {w.dueDate && (
                            <span className="ml-auto">
                              출고 약속 {w.dueDate}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-[var(--muted)]">
                      고객이 승인한 견적이 있습니다. 공장장이 승인 항목으로 작업
                      지시서를 만듭니다.
                      {autoWo && !r.manualWorkOrder && " (자동으로 만들지 못했습니다. 아래 단추로 만들어 주세요)"}
                    </p>
                  )}
                  {wmap && wmap.rows.length > 0 ? (
                    <WorkMapPanel rows={wmap.rows} damageState={wmap.damageState} inspect={wmap.inspect} damages={r.damages} marks={r.marks} car={carOf(v)} />
                  ) : prog && r.damages.length > 0 && (
                    <div className="mt-3">
                      {/* 수리 건 화면의 차 그림은 작업이 시작되면 여기 하나(진단 패널은 접고, 입고 차체 도면 패널은 뺌 — 대표 2026-12-06).
                          그래서 입고 때 있던 흠(수리 안 함)도 회색 네모로 겹쳐 보여 준다 */}
                      <CarMap label="부위별 작업 진행" fills={progressFills(r.damages, prog)} pins={[...progressPins(r.damages, prog, processLabel), ...priorPins(r.marks)]} car={carOf(v)} />
                      <ProgressLegend list={r.damages} prog={prog} processName={processLabel} />
                      <PriorLegend marks={r.marks} />
                    </div>
                  )}
                  {r.status === "working" && canConfirm && !wos.length && (
                    <form action={createWorkOrderAction} className="mt-3">
                      <input type="hidden" name="roId" value={r.id} />
                      <SubmitButton>작업 지시서 만들기</SubmitButton>
                    </form>
                  )}
                </Card>
              </div>
            )}
            {/* 요청 항목 진행표는 작업 패널 아래(대표 2026-12-07, 전에는 앞) */}
            {link && <ItemLinkCard rows={link.rows} issues={link.issues} />}
            {!view && autoWo && canConfirm && !wos.length && ["intake", "checked", "estimating"].includes(r.status) && (
              <Card title="작업 지시서 자동" help={{ kind: "panel", id: "ro.autoWo" }}>
                <form action={manualWorkOrderAction} className="flex flex-wrap items-center gap-2 text-sm">
                  <input type="hidden" name="roId" value={r.id} />
                  <input type="hidden" name="manual" value={r.manualWorkOrder ? "0" : "1"} />
                  <span className="text-[var(--muted)]">
                    {r.manualWorkOrder
                      ? "이 건은 공장장이 직접 지시서를 만들고 배정합니다."
                      : "고객이 승인하면 작업 지시서와 담당이 자동으로 정해집니다(설정 › 간소화)."}
                  </span>
                  <SubmitButton variant="secondary">{r.manualWorkOrder ? "자동으로 되돌리기" : "이 건은 공장장이 직접 배정"}</SubmitButton>
                </form>
              </Card>
            )}
            {/* 견적·부품 패널은 짧아 PC(xl)에서는 오른쪽 칸에 둔다(대표 2026-12-01 '패널 정돈·공간 낭비'). 휴대폰·좁은 화면은 이 자리 */}
            <div className="space-y-4 xl:hidden">
              {purchasePanel}
              {partsOutPanel}
              {noRepairPanel}
              {estimatePanel}
            </div>
            {show("diag") && r.status !== "intake" && (
              <div id="diag" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40 space-y-4">
              {tbGaps.length > 0 && (
                <Card title={`테크베이 요청 확인 필요 ${tbGaps.length}줄`} help={{ kind: "panel", id: "tb.gaps" }}>
                  <p className="mb-2 text-sm text-[var(--muted)]">판금·도장 요청인데 진단 줄이 없습니다. 넣거나, 정말 기타 요구면 닫으세요. 이 칸이 비어야 진단 확인이 됩니다.</p>
                  <ul className="divide-y divide-[var(--line)] text-sm">
                    {tbGaps.map((g) => (
                      <li key={g.no} className="flex flex-wrap items-center gap-2 py-2">
                        <span className="min-w-0 flex-1">
                          <b>요{g.no}</b> {g.text}
                          <span className="block text-xs text-[var(--muted)]">
                            {g.items.length ? `읽은 것: ${g.items.map(itemLabel).join(", ")}${g.method ? ` (${REQ_METHOD_LABEL[g.method]})` : ""}` : ""}
                            {g.why && <span className="text-[var(--warn)]"> {g.why}</span>}
                          </span>
                        </span>
                        {r.status === "checked" && canDiagnose ? (
                          <span className="flex gap-2">
                            {g.items.length > 0 && !g.why && (
                              <form action={techbayGapAction}>
                                <input type="hidden" name="id" value={r.id} />
                                <input type="hidden" name="no" value={g.no} />
                                <SubmitButton>진단 줄로 넣기</SubmitButton>
                              </form>
                            )}
                            {/* 직접 넣은 작업이 이미 있는 진단 번호에 들어가면 그 번호에 이 요청을 잇는다(대표 2026-12-28 51루1411 요7: 기타 요구로만 닫아 견적·공정·결과보고서가 끊김) */}
                            <form action={techbayGapAction} className="flex flex-wrap items-end gap-2">
                              <input type="hidden" name="id" value={r.id} />
                              <input type="hidden" name="no" value={g.no} />
                              <input type="hidden" name="mode" value="keep" />
                              <SelectField
                                help="tb.gapTarget"
                                name="damageId"
                                defaultValue=""
                                options={[
                                  { value: "", label: "기타 요구(넣을 작업 없음)" },
                                  ...r.damages.map((d) => ({ value: d.id, label: `${circled(d.seq)} ${partName(d.part, d.subPart)}${d.reqNos?.length ? `(요${d.reqNos.join("·요")})` : ""}에 잇기` })),
                                ]}
                              />
                              <SubmitButton variant="secondary">정리</SubmitButton>
                            </form>
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">{r.status === "checked" ? "기술자·공장장이 넣습니다" : "공장장이 '진단 다시 열기'를 누르면 넣을 수 있습니다"}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Diagnosis
                fresh={await freshForMany(db, "repair.damage", r.damages.map((d) => d.id))}
                roId={r.id}
                status={r.status}
                damages={r.damages}
                canDiagnose={canDiagnose}
                canConfirm={canConfirm}
                alsoEstimate={policy["simple.diag_auto"] === 1 && can(user, "estimate.write")}
                options={v.options ?? []}
                diagNote={r.diagNote}
                photos={r.damagePhotos}
                canPhoto={canDiagnose || user.roles.includes("advisor")}
                subExtras={subExtras}
                aliases={await loadAliases(db)}
                car={carOf(v)}
                marks={r.marks}
                // 작업이 시작되면(작업 지시서·진행 그림이 있으면) 진단은 끝난 일이라 접어 둔다(대표 2026-12-06, 설정 › 앱 설정에서 끔). 단계 화면에서는 펼침
                folded={look.panels.diagAfterWork && !view && !!prog && r.damages.length > 0}
                reqs={reqPick}
                tags={dmgTags}
                showCells={policy["diagnosis.show_cells"] === 1}
              />
              </div>
            )}
            {show("intake") && (
            <div id="intake" className="scroll-mt-20 pointer-fine:lg:scroll-mt-40 space-y-4">
            <Card
              title="입고 점검 결과"
              help={{ kind: "panel", id: "ro.done" }}
              // 끝난 입고 기록은 처음엔 접어 둔다(회사 처음 값: 설정 › 앱 설정, 대표 2026-12-06). '입고 점검' 단계 화면에서는 늘 펼침(접기 없음)
              noFold={!!view}
            >
              {/* 2열 기준은 화면 폭이 아니라 패널 폭(@container). PC 오른쪽 좁은 칸에서 값 칸이 70px로 좁아져 글자가 세로로 끊기던 것(대표 2026-12-09) */}
              <div className="@container">
              <dl className="grid text-sm @lg:grid-cols-2 @lg:gap-x-6">
                <Row k="주행거리">
                  {r.mileage != null &&
                    `${r.mileage.toLocaleString("ko-KR")}km`}
                </Row>
                {r.fuelPct != null && <Row k="연료량">{fuelLabel(r.fuelPct)}</Row>}
                <Row k="경고등">{r.warningLights}</Row>
                <Row k="차대번호·색상">
                  <ColorDot hex={v.colorHex} title={v.colorName ?? undefined} /> {[v.vin, v.colorCode].filter(Boolean).join(" · ")}
                </Row>
                <Row k="특이 사항">{r.bodyNotes.join(", ")}</Row>
                <Row k="남긴 물품">
                  {r.valuablesNone ? "없음(고객과 확인)" : r.valuables}
                </Row>
                <Row k="단말기">{r.devices.join(", ")}</Row>
                <Row k="열쇠">
                  {r.keyCount != null &&
                    `${r.keyCount}개 · 태그 ${r.keyTag ?? r.docNo}`}
                </Row>
                <Row k="세워 둔 곳">
                  {[r.parkSpot, r.coversOn && "보호 커버 씌움"]
                    .filter(Boolean)
                    .join(" · ")}
                </Row>
                <Row k="입고 방법">
                  {r.delivered ? `탁송 · ${r.driverName ?? ""}` : "고객 직접"}
                </Row>
                <Row k="메모">{r.intakeNote}</Row>
              </dl>
              </div>
            </Card>
            <Card title="입고 사진" help={{ kind: "panel", id: "ro.photos" }} noFold={!!view}>
              <PhotoSlots
                roId={r.id}
                photos={photos}
                minPhotos={minPhotos}
                readOnly
              />
            </Card>
            {Array.from({ length: visits - 1 }, (_, i) => i + 2).map((n) => (
              <Card key={n} title={`${n}차 입고 사진(부품대기 재입고)`} help={{ kind: "panel", id: "ro.photos" }} foldKey={`ro.photos.${n}`} fold={n === visits ? "open" : undefined}>
                <PhotoSlots roId={r.id} photos={photosOf(n)} minPhotos={0} readOnly={!(n === visits && r.status === "working" && canWrite)} bulk={policy["simple.photo_bulk"] === 1} />
              </Card>
            ))}
            {/* 점검을 마친 차체 도면은 보여 주기만 하므로 수리 건 화면에서는 뺀다. 수리 대상(O)은 진단 줄로 넘어갔고,
                입고 때 있던 흠은 진단·작업 그림에 회색 네모로 겹친다(대표 2026-12-06). '입고 점검' 단계 화면에서는 그대로 보인다 */}
            {view === "intake" && (
            <Card title="차체 도면" help={{ kind: "panel", id: "ro.diagram" }}>
              <BodyDiagram initial={r.marks} readOnly car={carOf(v)} />
            </Card>
            )}
            </div>
            )}
            {!view && (
            <Card title="고객에게 보일 사진" help={{ kind: "panel", id: "carbook.photos" }}>
              <CustomerPhotos roId={r.id} photos={custPhotos} editable={can(user, "customer.write")} />
            </Card>
            )}
          </div>
          <div className="space-y-4">
            <div className="hidden space-y-4 xl:block">
              {purchasePanel}
              {partsOutPanel}
              {noRepairPanel}
              {estimatePanel}
            </div>
            {show("intake") && (
            <Card
              title="고객 확인·서명"
              help={{ kind: "panel", id: "ro.sign" }}
            >
              {r.signedAt ? (
                <div className="space-y-2 text-sm">
                  <p>
                    {r.signaturePath ? (
                      <>
                        <Badge tone="ok">서명함</Badge> {r.signerName} ·{" "}
                      </>
                    ) : (
                      <>
                        <Badge tone="ok">점검 마침</Badge> 서명 생략(설정) ·{" "}
                      </>
                    )}
                    {fmtTime(r.signedAt)}
                  </p>
                  {r.signaturePath && (
                    <img
                      src={`/api/files/${r.signaturePath}`}
                      alt={`${r.signerName ?? "고객"} 서명`}
                      className="h-28 w-full rounded border border-[var(--line)] bg-white object-contain"
                    />
                  )}
                  <p className="text-xs text-[var(--muted)]">
                    점검 내용 확인·작업상 이동 동의 · 개인정보 필수 동의{" "}
                    {r.consent.required ? "있음" : "없음"}
                  </p>
                  {(r.status === "checked" || r.status === "estimating") && canWrite && (
                    <form action={reopenAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={r.id} />
                      <BareText help="ro.reopenReason" name="reopenReason" required />
                      <SubmitButton variant="secondary" small>
                        ↺ 다시 점검
                      </SubmitButton>
                    </form>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[var(--muted)]">
                  아직 점검을 마치지 않았습니다. 상담원·공장장·대표가 점검을 이어
                  합니다.
                </p>
              )}
            </Card>
            )}
            {fromConsult}
          </div>
        </div>
      )}
    </div>
  );
}
