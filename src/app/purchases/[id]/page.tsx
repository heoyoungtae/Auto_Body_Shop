import { Plate } from "@/app/_plate";
import { seoulDateTime } from "@/modules/platform/time";
import Link from "@/app/_link";
import { ntsWarning } from "@/modules/purchase/supplier-nts";
import { NtsWarn } from "../../suppliers/nts-warn";
import { PAY_TERMS, payTermLabel } from "@/modules/money/rules";
import { ShowWhen } from "../../consults/show-when";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { getDb } from "@/db/runtime";
import { itemPickList } from "@/modules/purchase/car-part";
import { freshFor, freshForMany } from "@/modules/platform/fresh";
import { can } from "@/modules/auth/permissions";
import { SupplierPicker } from "../../stock/supplier-picker";
import { supTail } from "../../stock/supplier-match";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { loadPolicy } from "@/modules/platform/policy";
import { defaultDueOn, getOrder, pastLines } from "@/modules/purchase/order";
import { returnsOfOrder } from "@/modules/purchase/return";
import { createReturnAction } from "../return-actions";
import { fixPriceAction } from "../price-fix-actions";
import { buyUnitOf, lateForRepair, packLabel, poTotals, suggestBuyQty, PO_KINDS, PO_STATUS, PO_TONE, receiptNeed, RETURN_STATUS, RETURN_TONE, returnable, SENT_VIA, type ReturnStatus, SUPPLIER_STATUS, type PoKind, type PoStatus, type SupplierStatus } from "@/modules/purchase/rules";
import { orderableStock } from "@/modules/purchase/stock";
import { PART_SOURCES, repairPicks } from "@/modules/purchase/car-part";
import { loadMoneyBasis } from "@/modules/purchase/money-basis-store";
import { priceBook } from "@/modules/purchase/price";
import { supplierBank, supplierOptions } from "@/modules/purchase/supplier";
import { PART_CODES } from "@/modules/repair/estimate-rules";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, DateField, InlineAmount, InlineText, NumberField, RadioRow, SelectField, TextAreaField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { DirtySubmit } from "../../_dirty-submit";
import { Badge, buttonClass, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { HelpButton } from "../../_help-drawer";
import { PhotoStrip } from "../../photo-strip";
import { BankLine } from "../../suppliers/bank-line";
import { orderAction, removeReceiptPhotoAction, uploadReceiptPhotoAction } from "../actions";
import { LineRows } from "../line-rows";
import { josa } from "@/modules/platform/josa";

const STEPS: PoStatus[] = ["draft", "review", "approved", "sent", "received"];
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 발주서(F-07-02): 품목 → 승인(전결) → 보내기·납기 회신 → 입고 검수(합격·불합격) → 반품 처리 → 세금계산서 */
export default async function PurchasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const r = await getOrder(db, id).catch(() => null);
  if (!r) notFound();
  const { o, lines, receipts, supplier: sup, ro, roDue, estimate: est, items, names } = r;
  const status = o.status as PoStatus;
  const order = can(user, "purchase.order");
  const draft = status === "draft" && order;
  const today = seoulDate();
  const nm = (u: string | null) => (u ? (names.get(u) ?? "-") : "-");
  const approverRole = o.approverRole as Role | null;
  const canApprove = status === "review" && approverRole && (user.roles.includes(approverRole) || user.roles.includes("owner")) && (o.createdBy !== user.id || user.roles.includes("owner"));
  const book = draft && o.kind === "stock" ? Object.fromEntries(await priceBook(db)) : {};
  const picks = draft ? await itemPickList(db) : [];
  const dueDefault = draft && !o.dueOn ? await defaultDueOn(db) : null;
  const dueCut = dueDefault ? (await loadPolicy(db, today))["stock.po_due_cutoff_hour"] : 0;
  const unlinked = lines.filter((l) => !l.stockItemId).length;
  const [sups, stock0, past, carPicks] = draft
    ? await Promise.all([supplierOptions(db, o.kind === "repair" ? "parts" : undefined), orderableStock(db), pastLines(db, o.supplierId, o.kind), o.kind === "repair" && o.repairOrderId ? repairPicks(db, o.repairOrderId) : Promise.resolve([])])
    : [[], [], [], []];
  // 이 발주서 업체가 주 거래 업체인 품목과 미달 품목을 앞에
  const stock = [...stock0].sort((a, b) => Number(b.supplierId === o.supplierId) - Number(a.supplierId === o.supplierId) || Number(b.low) - Number(a.low));
  const pick = (s: (typeof stock)[number]) => ({ id: s.id, name: s.name, spec: s.spec, unit: buyUnitOf(s), pack: packLabel(s), unitWon: s.unitWon, qty: s.qty, suggest: suggestBuyQty(s), low: s.low, mine: !!o.supplierId && s.supplierId === o.supplierId, partNo: s.partNo, kind: s.kind });
  // 수리 건 발주: 그 차종 부품 먼저, 그다음 도료·소모품(대표 2026-12-08)
  const linePicks = o.kind === "repair" ? [...carPicks, ...stock.filter((s) => s.kind === "paint" || s.kind === "consumable").map(pick)] : stock.map(pick);
  const supOpts = sups.map((s) => ({ id: s.id, name: s.name, status: s.status, tail: supTail(s, SUPPLIER_STATUS) }));
  const bank = sup && can(user, "supplier.bank") && (status === "partial" || status === "received") ? await supplierBank(db, user, sup.id) : undefined;
  const lineName = new Map(lines.map((l) => [l.id, l.name]));
  // 입고 끝난 줄의 단가 바로잡기: 지급 결의를 쓰는 사람(공장장·회계·대표)만
  const fixable = (status === "partial" || status === "received") && can(user, "expense.draft");
  // 동시 수정 확인 표(작성 중일 때 머리·품목 줄)
  const [freshHead, freshLines] = draft ? await Promise.all([freshFor(db, "po.header", id), freshForMany(db, "po.line", lines.map((l) => l.id))]) : [undefined, {} as Record<string, string>];
  const receiptList = (await loadMoneyBasis(db)).receipt;
  const anyPaint = lines.some((l) => l.stockItemId && items.get(l.stockItemId)?.expiryTracked);
  const left = lines.filter((l) => l.qty > l.receivedQty);
  // 정리정돈(대표 2026-12-16): 모두 비어 있는 품번·규격 열은 빼고, 모두 들어온 발주서는 입고 열 대신 제목에 '모두 입고'
  const hasPartNo = lines.some((l) => l.partNo || l.spec);
  const allIn = lines.length > 0 && lines.every((l) => l.receivedQty >= l.qty && !l.rejectedQty);
  const showIn = !allIn && ["sent", "partial", "received"].includes(status);
  const lineQty = new Map(lines.map((l) => [l.id, l.qty]));
  // 반품 전표(대표 2026-12-17): 입고한 발주서에서 만든다. 줄마다 돌려보낼 수 있는 수량(합격분·불합격분)
  const rts = await returnsOfOrder(db, id);
  const canRet = returnable(lines, rts);
  const retOpen = (status === "partial" || status === "received") && order && lines.some((l) => { const c = canRet.get(l.id)!; return c.ok + c.bad > 0; });
  const late = lateForRepair(o.replyDueOn, roDue);
  // 띠에 승인·발주 할 일(승인 요청·승인·보내기)이 있을 때. 끝난 기록(승인·보냄)은 머리 패널에 함께
  const actionable = status === "draft" || status === "review" || status === "approved";
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 py-0.5">
      <dt className="w-20 shrink-0 text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{v || "-"}</dd>
    </div>
  );
  return (
    <>
      <PageTitle
        help="purchases.detail"
        sub={`${PO_KINDS[o.kind as PoKind]} · 만든 때 ${fmtTime(o.createdAt)} · ${nm(o.createdBy)}`}
      >
        {o.docNo} <Badge tone={PO_TONE[status]}>{PO_STATUS[status]}</Badge>
      </PageTitle>
      <ErrorBox message={q.error} />
      {sup && ["draft", "review", "approved", "sent"].includes(status) && <NtsWarn text={ntsWarning(sup.name, sup.nts)} supplierId={sup.id} />}
      {q.notice && <Notice>{q.notice}</Notice>}
      {status !== "cancelled" && (o.payTerm ?? sup?.payTerm) === "prepay" && (
        <div className="mb-3">
          <Notice>
            선입금 매입처입니다. 발주를 승인하면 발주서 합계가 &lsquo;선급금(낼 돈)&rsquo;으로 잡혀 회계 담당의 지급 결의 할 일에 올라갑니다. 입금한 뒤 매입처에 발주서를 보내고, 물건이 들어오면 입고 검수를 하면 선급금이 매입으로 정리됩니다.{" "}
            <Link href="/money/payables" className="text-[var(--accent)]">
              외상매입금·미지급금
            </Link>
          </Notice>
        </div>
      )}
      {/* 단계·다음 할 일·취소를 한 줄 띠로(대표 2026-12-10 "일목요연 공간낭비 없앨 것"): 승인·발주 패널과 발주 취소 패널을 따로 두지 않는다 */}
      {status !== "cancelled" && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow)]">
          <ol className="flex flex-wrap items-center gap-1 text-xs">
            {STEPS.map((s, i) => {
              const at = status === "partial" ? 3 : STEPS.indexOf(status);
              return (
                <li key={s} className={`rounded-full px-2.5 py-1 ${at === i ? "bg-[var(--accent)] font-semibold text-white" : at > i ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
                  {at > i ? "✓ " : `${i + 1}. `}
                  {["작성", "승인", "발주서 보내기", "입고 검수", "입고 끝"][i]}
                </li>
              );
            })}
            {actionable && (
              <li className="ml-1">
                <HelpButton topic={{ kind: "panel", id: "po.approve" }} name="승인·발주" />
              </li>
            )}
          </ol>
          {/* 아직 보내지 않은 발주서인데 그 차가 이미 나갔으면 알림만(대표 2026-12-18): 잊고 남은 발주서인지 확인 */}
          {actionable && ro?.status === "delivered" && <span className="text-sm font-medium text-[var(--warn)]">⚠ 이 수리 건은 {ro.deliveredAt ? `${seoulDate(new Date(ro.deliveredAt)).slice(5)}에 ` : ""}출고됐습니다. 필요 없는 발주서면 취소하세요</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {status === "draft" &&
              (order ? (
                sup && sup.status !== "registered" ? (
                <AssistForm id={`po-submit-${id}`} action={orderAction} className="flex flex-wrap items-center gap-2" guard={false}>
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="submit" />
                  {sup && sup.status !== "registered" && (
                    <RadioRow help="po.emergency" name="emergency" required options={[
                      { value: "1", label: "긴급 사용(1회)", tone: "warn" },
                      { value: "0", label: "등록 뒤에 발주" },
                    ]} />
                  )}
                  <SubmitButton>승인 요청</SubmitButton>
                </AssistForm>
                ) : (
                  // 머리 양식을 함께 보내 고친 머리(매입처·요청 납기 등)를 먼저 저장하고 승인을 요청한다
                  <SubmitButton form={`po-head-${id}`} name="then" value="submit">승인 요청</SubmitButton>
                )
              ) : (
                <p className="text-sm text-[var(--muted)]">공장장이 작성하고 있습니다.</p>
              ))}
            {status === "review" &&
              (canApprove ? (
                <AssistForm id={`po-approve-${id}`} action={orderAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="approve" />
                  <span className="text-sm">
                    {won(o.totalWon)} · {sup?.name} · 요청 {fmtTime(o.submittedAt)} {nm(o.createdBy)}
                  </span>
                  <TextField help="po.decideNote" name="decideNote" />
                  <SubmitButton name="ok" value="1">승인</SubmitButton>
                  <SubmitButton name="ok" value="0" variant="danger" noValidate>
                    되돌리기
                  </SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm text-[var(--muted)]">{approverRole ? ROLE_LABEL[approverRole] : "승인자"} 승인을 기다립니다. 승인 전에는 보낼 수 없습니다.</p>
              ))}
            {status === "approved" &&
              (order ? (
                <AssistForm id={`po-send-${id}`} action={orderAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="send" />
                  <RadioRow help="po.via" name="via" required options={Object.entries(SENT_VIA).map(([value, label]) => ({ value, label }))} />
                  <DateField help="po.replyDueOn" name="replyDueOn" min={today} defaultValue={o.dueOn ?? ""} inlineDay />
                  <SubmitButton>보냈음</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm text-[var(--muted)]">승인됐습니다. 공장장이 발주서를 보냅니다.</p>
              ))}
            {order && ["draft", "review", "approved", "sent"].includes(status) && (
              <details className="relative">
                <summary className="flex h-9 cursor-pointer list-none items-center gap-1 rounded-md border border-[var(--danger)]/50 px-2.5 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10" title="발주 취소">
                  <span aria-hidden>✕</span> 취소
                </summary>
                <div className="absolute right-0 z-20 mt-1 w-80 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 shadow-[var(--shadow)]">
                  <p className="mb-2 flex items-center gap-1 text-sm font-semibold">
                    발주 취소 <HelpButton topic={{ kind: "panel", id: "po.cancel" }} name="발주 취소" />
                  </p>
                  <AssistForm id={`po-cancel-${id}`} action={orderAction} className="space-y-2">
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="intent" value="cancel" />
                    <TextField help="po.cancelReason" name="cancelReason" required />
                    {status === "sent" && <p className="text-xs text-[var(--muted)]">이미 보낸 발주서입니다. 매입처에도 취소를 알리세요.</p>}
                    <SubmitButton variant="danger">발주 취소</SubmitButton>
                  </AssistForm>
                </div>
              </details>
            )}
          </div>
        </div>
      )}
      <div className="grid gap-4">
        <Card
          title="발주서 머리"
          help={{ kind: "panel", id: "po.header" }}
          actions={draft ? <DirtySubmit form={`po-head-${id}`} initiallyDirty={!!dueDefault}>저장</DirtySubmit> : undefined}
        >
          <div className="@container">
          <dl className="grid gap-x-6 text-sm @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
            {ro &&
              row(
                "수리 건",
                <Link href={`/repairs/${ro.id}`} className="text-[var(--accent)]">
                  <Plate v={ro.plateNo} /> {ro.model} · {ro.docNo} · {ro.customerName}
                </Link>,
              )}
            {est && row("견적", `${est.docNo}(고객 승인 부품)`)}
            {roDue && row("출고 약속", roDue)}
            {!draft && row("매입처", sup ? <Link href={`/suppliers/${sup.id}`} className="text-[var(--accent)]">{sup.name}{sup.status !== "registered" ? ` (${SUPPLIER_STATUS[sup.status as SupplierStatus]})` : ""}</Link> : null)}
            {!draft && row("요청 납기", o.dueOn)}
            {o.replyDueOn && row("회신 납기", <span className={late ? "font-bold text-[var(--danger)]" : ""}>{o.replyDueOn}{late ? " — 출고 약속보다 늦음" : ""}</span>)}
            {!draft && o.payTerm && row("결제 조건", payTermLabel(o.payTerm, o.payDay))}
            {!draft && row("메모", o.note)}
            {o.returnNote && status === "draft" && row("되돌림", <span className="text-[var(--danger)]">{o.returnNote}</span>)}
            {o.cancelReason && row("취소 이유", o.cancelReason)}
            {o.approvedAt && row("승인", `${nm(o.approvedBy)} · ${fmtTime(o.approvedAt)}`)}
            {o.sentAt && row("보냄", `${SENT_VIA[o.sentVia as keyof typeof SENT_VIA] ?? "-"} · ${nm(o.sentBy)} · ${fmtTime(o.sentAt)}`)}
          </dl>
          </div>
          {(status === "sent" || status === "partial") && order && (
            <AssistForm id={`po-reply-${id}`} action={orderAction} className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="intent" value="reply" />
              <DateField help="po.replyDueOn" name="replyDueOn" required defaultValue={o.replyDueOn ?? ""} inlineDay />
              <SubmitButton variant="secondary">납기 회신 저장</SubmitButton>
            </AssistForm>
          )}
          {draft && (
            <AssistForm id={`po-head-${id}`} domId={`po-head-${id}`} action={orderAction} fresh={freshHead} className="mt-2">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="intent" value="header" />
              {/* 매입처·요청 납기·결제 조건·메모를 한 흐름에: 넓으면 한 줄, 좁으면 저절로 줄바꿈 */}
              <section className="fld-row">
                <SupplierPicker helpKey="po.supplierId" required defaultValue={o.supplierId ?? null} suppliers={supOpts} canCreate={can(user, "supplier.manage")} />
                <DateField help="po.dueOn" name="dueOn" min={today} defaultValue={o.dueOn ?? dueDefault ?? ""} from={dueDefault ? `기본(${dueCut}시 전 당일·뒤 다음 날)` : undefined} inlineDay />
                {(() => {
                  const sp = sups.find((x) => x.id === o.supplierId);
                  return (
                    <ShowWhen field="payTerm" initial={o.payTerm ?? ""} cases={{ next_day: <NumberField help="po.payDay" name="payDay" unit="일" min={1} max={31} required defaultValue={o.payDay ?? sp?.payDay ?? 10} /> }}>
                      <SelectField
                        help="po.payTerm"
                        name="payTerm"
                        defaultValue={o.payTerm ?? ""}
                        placeholder={sp ? `매입처 조건 따름(${payTermLabel(sp.payTerm, sp.payDay)})` : "매입처 조건 따름"}
                        from={!o.payTerm && sp ? "매입처" : undefined}
                        options={Object.entries(PAY_TERMS).map(([value, label]) => ({ value, label }))}
                      />
                    </ShowWhen>
                  );
                })()}
                <TextAreaField help="po.note" name="note" rows={1} defaultValue={o.note ?? ""} />
              </section>
            </AssistForm>
          )}
        </Card>

        <div>
          <Card title={`품목 ${lines.length}줄${allIn ? " · 모두 입고" : ""}`} help={{ kind: "panel", id: "po.lines" }}>
            {unlinked > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-3 py-2 text-sm">
                <span>
                  <b>품목 없는 줄 {unlinked}개</b> — 등록되지 않은 부품·자재는 쓰지 않습니다. 줄마다 품목을 고르거나, 자동 연결을 누르세요{o.kind === "repair" ? "(없으면 간편 등록·보완 필요)" : ""}.
                </span>
                {draft && (
                  <form action={orderAction}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="intent" value="autolink" />
                    <button className={buttonClass("secondary")}>품목 자동 연결</button>
                  </form>
                )}
              </div>
            )}
            <div className="overflow-x-auto">
              <table data-cards-wide="" className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-3">#</th>
                    <th className="w-full min-w-[12rem] pr-3">품명</th>
                    {hasPartNo && <th className="whitespace-nowrap pr-4">품번·규격</th>}
                    {o.kind === "repair" && <th className="whitespace-nowrap pr-4">부품 코드</th>}
                    <th className="whitespace-nowrap pr-4 text-right">수량</th>
                    <th className="whitespace-nowrap pr-4 text-right">단가</th>
                    <th className="whitespace-nowrap pr-4 text-right">공급가액</th>
                    <th className="whitespace-nowrap pr-4 text-right">부가세</th>
                    <th className="whitespace-nowrap pr-4 text-right">합계</th>
                    {showIn && <th className="whitespace-nowrap text-right">입고</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-2 text-xs">{l.seq}</td>
                      <td className="pr-2">
                        {/* 품명을 누르면 재고 품목으로('(품목)' 꼬리표 대신, 대표 2026-12-16 정리정돈) */}
                        {l.stockItemId ? (
                          <Link href={`/stock/${l.stockItemId}`} className="hover:text-[var(--accent)] hover:underline" title="재고 품목 보기">
                            {l.name}
                          </Link>
                        ) : (
                          l.name
                        )}
                        {l.estimateLineId && <span className="ml-1 text-xs text-[var(--muted)]">(견적)</span>}
                        {canRet.get(l.id)!.okTook + canRet.get(l.id)!.badTook > 0 && (
                          <span className="ml-1">
                            <Badge tone="danger">반품 {canRet.get(l.id)!.okTook + canRet.get(l.id)!.badTook}</Badge>
                          </span>
                        )}
                        {l.stockItemId ? (
                          items.get(l.stockItemId)?.needsReview && (
                            <span className="ml-1">
                              <Badge tone="warn">보완 필요</Badge>
                            </span>
                          )
                        ) : (
                          <span className="ml-1">
                            <Badge tone="warn">품목 없음</Badge>
                          </span>
                        )}
                        {fixable && l.receivedQty - l.rejectedQty > 0 && (
                          // 입고 끝난 줄 단가 바로잡기(대표 2027-01-02). 정리정돈(대표 2027-01-02 "화면 정리 정돈하라"): 좁은 단가 열 안에
                          // 칸을 펼치면 열이 늘고 칸·글이 잘렸다 → 고치기 ✎ 처럼 품명 옆 ✎, 칸은 품명 아래 '바른 단가 | 까닭 | 바로잡기' 한 줄
                          <details className="inline">
                            <summary className="ml-1 inline cursor-pointer list-none text-[var(--accent)]" title="단가 바로잡기" aria-label="단가 바로잡기">✎</summary>
                            <form action={fixPriceAction} className="mt-2 flex w-full flex-wrap items-center gap-x-3 gap-y-2">
                              <input type="hidden" name="orderId" value={o.id} />
                              <input type="hidden" name="lineId" value={l.id} />
                              <InlineAmount help="po.fixUnit" label="바른 단가" name="unitWon" required narrow defaultValue={l.unitWon} />
                              <InlineText help="po.fixReason" label="까닭" name="reason" required grow placeholder="예: 청구서 단가" />
                              <SubmitButton variant="secondary">바로잡기</SubmitButton>
                              <HelpButton topic={{ kind: "field", id: "po.fixUnit" }} name="단가 바로잡기" />
                            </form>
                          </details>
                        )}
                        {draft && (
                          <details className="inline [&[open]]:block">
                            <summary className="ml-1 inline cursor-pointer list-none text-[var(--accent)]" title="이 줄 고치기" aria-label="이 줄 고치기">✎</summary>
                            <AssistForm id={`po-line-${l.id}`} action={orderAction} fresh={freshLines[l.id]} className="mt-2 grid gap-2 md:grid-cols-3">
                              <input type="hidden" name="id" value={id} />
                              <input type="hidden" name="intent" value="line" />
                              <input type="hidden" name="lineId" value={l.id} />
                              {/* 품목이 이어진 줄은 수량·단가만 고친다(대표 2026-12-08). 다른 품목이면 줄을 지우고 새로 넣는다 */}
                              {l.stockItemId ? (
                                <>
                                  <input type="hidden" name="stockItemId" value={l.stockItemId} />
                                  <input type="hidden" name="name" value={l.name} />
                                  <input type="hidden" name="partNo" value={l.partNo ?? ""} />
                                  <input type="hidden" name="spec" value={l.spec ?? ""} />
                                  <input type="hidden" name="partCode" value={l.partCode ?? ""} />
                                  <p className="text-xs text-[var(--muted)] md:col-span-3">품목 값(품명·품번·규격·부품 코드)은 품목에서 옵니다. 여기서는 수량·단가만 고칩니다.</p>
                                </>
                              ) : (
                              <>
                              <div className="md:col-span-3">
                                <SelectField help="po.stockItem" name="stockItemId" defaultValue={l.stockItemId ?? ""} placeholder="품목 고르기(없으면 아래 '새 품목으로 등록')" options={picks.map((p) => ({ value: p.id, label: `${p.name}${p.partNo ? ` · ${p.partNo}` : ""}${p.spec ? ` · ${p.spec}` : ""}${p.needsReview ? " (보완 필요)" : ""}` }))} />
                                {!l.stockItemId && <CheckGroup help="po.newItem" name="newItem" options={[{ value: "1", label: "목록에 없으면 이 줄 이름으로 새 품목 등록(간편 등록)" }]} />}
                              </div>
                              <TextField help="po.lineName" name="name" required defaultValue={l.name} />
                              <TextField help="po.partNo" name="partNo" defaultValue={l.partNo ?? ""} />
                              <TextField help="po.spec" name="spec" defaultValue={l.spec ?? ""} />
                              {o.kind === "repair" && <SelectField short help="po.partCode" name="partCode" required defaultValue={l.partCode ?? ""} from={l.estimateLineId ? "견적" : undefined} options={Object.entries(PART_CODES).map(([value, label]) => ({ value, label }))} />}
                              </>
                              )}
                              <NumberField help="po.qty" name="qty" required min={1} unit={l.stockItemId && items.get(l.stockItemId) ? buyUnitOf(items.get(l.stockItemId)!) : "개"} defaultValue={l.qty} />
                              <NumberField help="po.unitWon" name="unitWon" required min={0} unit="원" defaultValue={l.unitWon} />
                              <div className="flex gap-2 md:col-span-3">
                                <SubmitButton variant="secondary">줄 저장</SubmitButton>
                                <SubmitButton name="intent" value="removeLine" variant="danger" noValidate>
                                  줄 지우기
                                </SubmitButton>
                              </div>
                            </AssistForm>
                          </details>
                        )}
                      </td>
                      {hasPartNo && <td className="whitespace-nowrap pr-4 text-xs">{[l.partNo, l.spec].filter(Boolean).join(" · ") || "-"}</td>}
                      {o.kind === "repair" && <td className="pr-4 text-xs">{l.partCode ?? "-"}</td>}
                      <td className="pr-4 text-right tabular-nums">{l.qty}</td>
                      <td className="whitespace-nowrap pr-4 text-right tabular-nums">
                        {l.unitWon.toLocaleString("ko-KR")}
                      </td>
                      {(() => {
                        // 줄 부가세는 발주서 합계와 같은 계산(poTotals). 아래 총계는 발주서 값 그대로
                        const t = poTotals([l]);
                        return (
                          <>
                            <td className="pr-4 text-right tabular-nums">{t.supply.toLocaleString("ko-KR")}</td>
                            <td className="pr-4 text-right tabular-nums">{(t.total - t.supply).toLocaleString("ko-KR")}</td>
                            <td className="pr-4 text-right tabular-nums">{t.total.toLocaleString("ko-KR")}</td>
                          </>
                        );
                      })()}
                      {showIn && <td className={`whitespace-nowrap text-right text-xs ${l.receivedQty >= l.qty ? "text-[var(--ok)]" : ""}`}>
                        {l.receivedQty}/{l.qty}
                        {l.rejectedQty > 0 && <span className="text-[var(--danger)]"> ({l.rejectedQty})</span>}
                        {/* 작업자가 부품 칸 '끝'을 누른 도착(대표 2026-12-10). 입고 검수는 아래 '입고 검수'에서 따로 */}
                        {l.arrivedAt && l.receivedQty < l.qty && (
                          <div className="text-[var(--accent)]" title="작업자가 태블릿·휴대폰 부품 칸에서 '끝'을 눌렀습니다. 수량·상태는 입고 검수에서 확인하세요">
                            도착 {seoulDateTime(l.arrivedAt).slice(5)}
                            {l.arrivedBy && r.names.get(l.arrivedBy) ? ` ${r.names.get(l.arrivedBy)}` : ""}
                          </div>
                        )}
                      </td>}
                    </tr>
                  ))}
                </tbody>
                {lines.length > 0 && (
                  <tfoot className="border-t-2 border-[var(--line)] font-semibold">
                    <tr>
                      <td colSpan={4 + (hasPartNo ? 1 : 0) + (o.kind === "repair" ? 1 : 0)} className="py-2 pr-4 text-right">합계</td>
                      {/* 휴대폰 카드에서는 이름표를 붙여 '공급가액 … 부가세 … 합계 …' 한 줄로 */}
                      <td data-label="공급가액" className="pr-4 text-right tabular-nums">{o.supplyWon.toLocaleString("ko-KR")}</td>
                      <td data-label="부가세" className="pr-4 text-right tabular-nums">{(o.totalWon - o.supplyWon).toLocaleString("ko-KR")}</td>
                      <td data-label="합계" className="pr-4 text-right tabular-nums">{o.totalWon.toLocaleString("ko-KR")}</td>
                      {showIn && <td />}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {draft && (
              <details className="mt-3" open={!lines.length}>
                <summary className="cursor-pointer text-sm text-[var(--accent)]">품목 넣기</summary>
                <AssistForm id={`po-addlines-${id}`} action={orderAction} className="mt-2">
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="intent" value="lines" />
                  <LineRows
                    kind={o.kind === "repair" ? "repair" : "stock"}
                    stock={linePicks}
                    suppliers={supOpts}
                    canAddSupplier={can(user, "supplier.manage")}
                    sources={PART_SOURCES}
                    roId={o.repairOrderId}
                    past={past}
                    partCodes={Object.entries(PART_CODES).map(([value, label]) => ({ value, label }))}
                    prices={book}
                    supplierId={o.supplierId ?? ""}
                  />
                </AssistForm>
              </details>
            )}
          </Card>
        </div>

        {(status === "sent" || status === "partial") && can(user, "purchase.receive") && (
          <div>
            <Card title="입고 검수" help={{ kind: "panel", id: "po.receive" }}>
              <AssistForm id={`po-rcv-${id}-${receipts.length}`} action={orderAction} className="space-y-3">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="intent" value="receive" />
                {left.map((l) => {
                  const it = l.stockItemId ? items.get(l.stockItemId) : null;
                  return (
                    <fieldset key={l.id} className="grid gap-2 rounded-md border border-[var(--line)] p-2 md:grid-cols-3 2xl:grid-cols-5">
                      <input type="hidden" name="lineId" value={l.id} />
                      <legend className="px-1 text-sm font-semibold">
                        {l.name} <span className="text-xs font-normal text-[var(--muted)]">남은 {l.qty - l.receivedQty}{it ? buyUnitOf(it) : "개"}{it && packLabel(it) ? ` (${packLabel(it)}, 재고에는 낱개로 더함)` : ""}{l.partNo ? ` · ${l.partNo}` : ""}</span>
                      </legend>
                      <NumberField help="po.rcvOk" name={`ok_${l.id}`} min={0} max={l.qty - l.receivedQty} unit={it ? buyUnitOf(it) : "개"} defaultValue={l.qty - l.receivedQty} />
                      <NumberField help="po.rcvBad" name={`bad_${l.id}`} min={0} unit={it?.unit ?? "개"} defaultValue={0} />
                      {it?.expiryTracked && (
                        <>
                          <TextField help="po.lot" name={`lot_${l.id}`} />
                          <DateField help="po.expiresOn" name={`exp_${l.id}`} min={today} quick={[]} />
                        </>
                      )}
                      {it && <TextField help="po.location" name={`loc_${l.id}`} defaultValue={it.location ?? ""} from={it.location ? "재고 품목" : undefined} />}
                    </fieldset>
                  );
                })}
                <CheckGroup help="po.checks" name="checks" options={receiptNeed(receiptList, !!anyPaint).map((c) => ({ value: c.key, label: c.label }))} />
                <TextAreaField help="po.badNote" name="badNote" rows={2} />
                <RadioRow help="po.needNc" name="needNc" defaultValue="0" options={[
                  { value: "0", label: "발행 안 함" },
                  { value: "1", label: "부적합 발행", tone: "warn" },
                ]} />
                <SubmitButton>검수 저장</SubmitButton>
              </AssistForm>
            </Card>
          </div>
        )}

        {/* 검수 기록과 세금계산서는 한 줄에 나란히(대표 2026-12-08 빈 곳 없애기) */}
        <div className="grid items-start gap-4 xl:grid-cols-2">
        {receipts.length > 0 && (
          <div>
          <Card title={`검수 기록 ${receipts.length}회`} help={{ kind: "panel", id: "po.receipts" }}>
            <ul className="divide-y divide-[var(--line)] text-sm">
              {receipts.map((rc) => (
                <li key={rc.id} className="space-y-1 py-2">
                  {(() => {
                    // 한 번에 모든 줄이 주문 수량대로 합격이면 '10줄 모두 합격' 한마디. 아니면 줄마다 한 줄(품목 표를 되풀이하지 않음, 대표 2026-12-16)
                    const whole = rc.lines.length === lines.length && rc.lines.every((x) => !x.bad && !x.lot && x.ok === lineQty.get(x.lineId));
                    return (
                      <>
                        <p className="flex flex-wrap items-center gap-x-2">
                          <span className="tabular-nums">{fmtTime(rc.receivedAt)}</span>
                          <span className="text-[var(--muted)]">·</span>
                          <span>{nm(rc.receivedBy)}</span>
                          <span className="text-[var(--muted)]">·</span>
                          {whole ? <span className="text-[var(--ok)]">{rc.lines.length}줄 모두 합격</span> : <span>{rc.lines.length}줄 검수</span>}
                        </p>
                        {!whole && (
                          <ul className="text-xs">
                            {rc.lines.map((x) => (
                              <li key={x.lineId} className="flex gap-2 py-0.5">
                                <span className="min-w-0 flex-1 truncate">{lineName.get(x.lineId) ?? "?"}</span>
                                <span className="shrink-0 tabular-nums">
                                  합격 {x.ok}
                                  {x.bad ? <span className="text-[var(--danger)]"> · 불합격 {x.bad}</span> : null}
                                  {x.lot ? ` · 로트 ${x.lot}${x.expiresOn ? ` ~${x.expiresOn}` : ""}` : ""}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    );
                  })()}
                  {rc.badNote && (
                    <p className="text-[var(--danger)]">
                      불합격: {rc.badNote}
                      {rc.ncId && (
                        <>
                          {" "}
                          ·{" "}
                          <Link href={`/nc/${rc.ncId}`} className="text-[var(--accent)]">
                            부적합 보고서
                          </Link>
                        </>
                      )}
                    </p>
                  )}
                  {rc.badNote && (rc.returnDoneAt ? (
                    <p className="text-xs text-[var(--muted)]">반품·교환: {rc.returnNote} ({fmtTime(rc.returnDoneAt)})</p>
                  ) : order ? (
                    <AssistForm id={`po-ret-${rc.id}`} action={orderAction} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={id} />
                      <input type="hidden" name="intent" value="returnDone" />
                      <input type="hidden" name="receiptId" value={rc.id} />
                      <TextField help="po.returnNote" name="returnNote" required />
                      <SubmitButton variant="secondary">반품·교환 처리함</SubmitButton>
                      <a href="#returns" className="text-sm text-[var(--accent)]">돌려보낼 거면 반품 전표 ↓</a>
                    </AssistForm>
                  ) : (
                    <Badge tone="warn">반품 대기</Badge>
                  ))}
                  <PhotoStrip fields={{ receiptId: rc.id }} upload={uploadReceiptPhotoAction} remove={removeReceiptPhotoAction} photos={rc.photos} editable={can(user, "purchase.receive")} label="검수" />
                </li>
              ))}
            </ul>
          </Card>
          </div>
        )}

        {(status === "partial" || status === "received") && (
          <Card title="세금계산서·거래명세서" help={{ kind: "panel", id: "po.invoice" }}>
            {sup && <NtsWarn text={ntsWarning(sup.name, sup.nts, o.invoiceOn)} supplierId={sup.id} />}
            {bank !== undefined && sup && (
              <div className="mb-2 flex gap-2 text-sm">
                <span className="w-20 shrink-0 py-0.5 text-[var(--muted)]">입금 계좌</span>
                <div className="min-w-0">
                  <BankLine bank={bank} supplierId={sup.id} />
                </div>
              </div>
            )}
            {o.invoiceNo ? (
              <dl className="text-sm">
                {row("번호", o.invoiceNo)}
                {row("발행일", o.invoiceOn)}
                {row("연결", nm(o.invoiceBy))}
              </dl>
            ) : can(user, "purchase.invoice") ? (
              <AssistForm id={`po-iv-${id}`} action={orderAction}>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="intent" value="invoice" />
                {/* 번호·발행일·연결을 한 흐름에(자리 되면 한 줄), 금액 확인은 단추 옆 짧게(대표 2026-12-16 정리정돈) */}
                <section className="fld-row items-center">
                  <TextField help="po.invoiceNo" name="invoiceNo" required />
                  <DateField help="po.invoiceOn" name="invoiceOn" required defaultValue={today} inlineDay />
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <SubmitButton>연결</SubmitButton>
                    <span className="text-sm text-[var(--muted)]">
                      발주 금액 <b className="text-[var(--fg)] tabular-nums">{won(o.totalWon)}</b>{josa(won(o.totalWon), "과")} 같은지 확인
                    </span>
                  </div>
                </section>
              </AssistForm>
            ) : (
              <p className="text-sm text-[var(--muted)]">회계 담당이 세금계산서를 받으면 연결합니다.</p>
            )}
          </Card>
        )}

        </div>

        {(rts.length > 0 || retOpen) && (
          <Card id="returns" title={`반품${rts.length ? ` ${rts.length}건` : ""}`} help={{ kind: "panel", id: "po.returns" }}>
            {rts.length > 0 && (
              <ul className="mb-2 divide-y divide-[var(--line)] text-sm">
                {rts.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center gap-x-2 py-1.5">
                    <Link href={`/purchases/returns/${x.id}`} className="font-mono text-xs text-[var(--accent)]">
                      {x.docNo}
                    </Link>
                    <Badge tone={RETURN_TONE[x.status as ReturnStatus]}>{RETURN_STATUS[x.status as ReturnStatus]}</Badge>
                    <span className="min-w-0 flex-1 truncate">{x.lines.map((y) => `${y.name} ${y.qty}${y.bad ? "(불합격분)" : ""}`).join(", ")}</span>
                    <span className="tabular-nums">{x.totalWon ? `−${won(x.totalWon)}` : "금액 없음"}</span>
                    <span className="text-xs text-[var(--muted)]">{x.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            {retOpen && (
              <details open={!rts.length}>
                <summary className="cursor-pointer text-sm text-[var(--accent)]">반품 전표 만들기</summary>
                <AssistForm id={`po-rt-${id}`} action={createReturnAction} className="mt-2">
                  <input type="hidden" name="orderId" value={id} />
                  {(() => {
                    // 한 개씩 받은 줄은 눌러 고르기(대부분), 여러 개 받은 줄·불합격분만 수량 칸(대표 공간 낭비 싫어함)
                    const cand = lines.filter((l) => canRet.get(l.id)!.ok + canRet.get(l.id)!.bad > 0);
                    const one = cand.filter((l) => canRet.get(l.id)!.ok === 1);
                    const many = cand.filter((l) => canRet.get(l.id)!.ok > 1 || canRet.get(l.id)!.bad > 0);
                    return (
                      <>
                        {cand.map((l) => <input key={l.id} type="hidden" name="poLineId" value={l.id} />)}
                        {one.length > 0 && <CheckGroup help="pr.pick" name="pick" options={one.map((l) => ({ value: l.id, label: `${l.name} · ${won(l.unitWon)}` }))} />}
                        {many.length > 0 && (
                          <section className="fld-row mt-1">
                            {many.map((l) => {
                              const c = canRet.get(l.id)!;
                              return (
                                <Fragment key={l.id}>
                                  {c.ok > 1 && <NumberField help="pr.okQty" name={`ok_${l.id}`} label={`${l.name} 수량`} min={0} max={c.ok} defaultValue={0} unit="개" />}
                                  {c.bad > 0 && <NumberField help="pr.badQty" name={`bad_${l.id}`} label={`${l.name} 불합격분`} min={0} max={c.bad} defaultValue={c.bad} unit="개" />}
                                </Fragment>
                              );
                            })}
                          </section>
                        )}
                      </>
                    );
                  })()}
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <TextField help="pr.reason" name="reason" required />
                    <SubmitButton>반품 전표 만들기</SubmitButton>
                  </div>
                </AssistForm>
              </details>
            )}
          </Card>
        )}

      </div>
    </>
  );
}
