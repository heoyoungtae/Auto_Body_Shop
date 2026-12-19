import { Plate } from "@/app/_plate";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { loadPolicy } from "@/modules/platform/policy";
import { can } from "@/modules/auth/permissions";
import { PAY_IN_METHODS, RECEIPT_KINDS } from "@/modules/money/rules";
import { insurerReceivables, unrecordedDeliveries } from "@/modules/money/receipts";
import { bizDesk, claimTodos, perRoReceivables, statementTodos } from "@/modules/money/money-desk";
import { CONFIRM_STATE_LABEL } from "@/modules/money/ar-confirm";
import { CLAIM_DOCS, CLAIM_STATUS_LABEL } from "@/modules/repair/claim-rules";
import { runList, type Q } from "@/modules/listq/core";
import { paymentsList } from "@/modules/listq/defs/money";
import { ListBar, ListPager } from "../_list-bar";
import { seoulDate } from "@/modules/platform/time";
import { requireUser } from "../_lib/session";
import { CheckGroup, InlineAmount, InlineDate, InlineNumber, InlineSelect, InlineText } from "../_input";
import { MoreRows } from "../_more";
import { SubmitButton } from "../_submit";
import { deliveryAction } from "../repairs/qc-actions";
import { claimAction } from "../repairs/claim-actions";
import { paymentAction } from "./actions";
import { billAction, issueDraftAction } from "./accounts/actions";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle, Panels } from "../_ui";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;
/** 목록 패널에서 처음 보이는 줄 수(나머지는 더보기) */
const FIRST = 8;
/** 줄을 누르면 그 자리에 펼쳐지는 처리 칸 */
const formBox = "mt-1.5 flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-[var(--surface-2)] p-2";
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

/**
 * 청구·수납(STD-12 12.1·12.3). 대표 2026-12-18 "모든 청구와 수납이 이곳에서": 발급(정비점검명세서·거래명세서) → 업체 청구서(임시·발행·입금)
 * → 고객 미수(건별) → 보험 청구(청구 전·입금 대기) → 입금 전표. 계산은 이미 있는 기능을 그대로 쓰고 이 화면은 모아 보이고 바로 처리한다.
 */
export default async function MoneyPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "money.view"))
    return <p className="text-sm text-[var(--muted)]">청구·수납은 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const today = seoulDate();
  const dunDays = (await loadPolicy(db, today))["money.ar_dun_days"];
  const [todo, sts, biz, car, iar, claims, pays] = await Promise.all([
    unrecordedDeliveries(db),
    statementTodos(db),
    bizDesk(db),
    perRoReceivables(db),
    insurerReceivables(db),
    claimTodos(db),
    runList(db, paymentsList, user, q),
  ]);
  const lr = pays;
  const desk = can(user, "delivery.do") || can(user, "money.receive");
  const issuer = can(user, "money.close_month");
  const receiver = can(user, "money.receive");
  const carSum = car.reduce((a, r) => a + r.remain, 0);
  const iarSum = iar.reduce((a, r) => a + r.claimedWon, 0);
  const draftSum = biz.reduce((a, b) => a + b.drafts.reduce((s, d) => s + d.totalWon, 0), 0);
  const billSum = biz.reduce((a, b) => a + b.bills.reduce((s, x) => s + x.remain, 0), 0);
  const overdue = biz.reduce((a, b) => a + b.bills.filter((x) => x.overdue).length, 0);
  const toIssue = sts.filter((s) => s.kind === "issue").length;
  const unsent = biz.reduce((a, b) => a + b.unsent, 0);

  // 숫자 띠(통장·카드 내역과 같은 꼴): 상자 대신 한 줄에 '이름 값', 누르면 그 패널로
  const tile = (href: string, label: string, v: string, tone = "") => (
    <a href={href} className="inline-flex items-baseline gap-1.5 whitespace-nowrap hover:underline">
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <b className={`tabular-nums ${tone}`}>{v}</b>
    </a>
  );
  const sep = <span className="text-[var(--line-strong)]">|</span>;
  const more = (i: number) => ({ "data-more": i >= FIRST ? "" : undefined, hidden: i >= FIRST });

  return (
    <>
      <PageTitle
        help="money"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/money/accounts" className={buttonClass("secondary")}>
              매출처 원장
            </Link>
            {(can(user, "claim.desk") || can(user, "claim.money")) && (
              <Link href="/claims" className={buttonClass("secondary")}>
                보험 청구
              </Link>
            )}
            {can(user, "money.close_day") && (
              <Link href="/money/close" className={buttonClass("secondary")}>
                마감
              </Link>
            )}
          </div>
        }
      >
        청구·수납
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}

      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-sm">
        {tile("#issue", "명세서 발급", `${toIssue}대`, toIssue ? "text-[var(--warn)]" : "")}
        {sep}
        {tile("#issue", "거래명세서 안 줌", `${unsent}장`, unsent ? "text-[var(--warn)]" : "")}
        {sep}
        {tile("#bills", "청구 전", won(draftSum))}
        {sep}
        {tile("#bills", "청구서 미수", won(billSum), overdue ? "text-[var(--danger)]" : "")}
        {overdue > 0 && <Badge tone="danger">연체 {overdue}</Badge>}
        {sep}
        {tile("#ar", "고객 미수", won(carSum))}
        {sep}
        {tile("#insurer", "보험 청구 전", `${claims.length}건`)}
        {sep}
        {tile("#insurer", "보험 미수", won(iarSum))}
        {todo.length > 0 && (
          <>
            {sep}
            {tile("#todo", "수납 안 적은 출고", `${todo.length}건`, "text-[var(--warn)]")}
          </>
        )}
      </div>

      <Panels min="28rem">
        {/* 1. 발급: 정비점검명세서(모든 고객)·거래명세서(업체) */}
        <Card id="issue" title="명세서 발급" help={{ kind: "panel", id: "money.issue" }}>
          <h3 className="mb-1 flex text-xs font-semibold text-[var(--muted)]">정비점검명세서{toIssue > 0 && <span className="ml-auto font-normal">출고 주행거리 확인하고 발급</span>}</h3>
          {sts.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {sts.map((r, i) => (
                <li key={r.roId} {...more(i)} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                  <Link href={`/repairs/${r.roId}`} className="font-medium text-[var(--accent)]">
                    <Plate v={r.plateNo} />
                  </Link>
                  <span className="text-[var(--muted)]">{r.customerName}</span>
                  {r.business && <Badge>업체</Badge>}
                  {r.insurance && <Badge>보험</Badge>}
                  {r.kind === "issue" ? (
                    desk ? (
                      <form action={deliveryAction} className="ml-auto flex items-center gap-1.5">
                        <input type="hidden" name="roId" value={r.roId} />
                        <input type="hidden" name="intent" value="issue" />
                        <input type="hidden" name="then" value="print" />
                        <InlineNumber help="dl.mileageOut" name="mileageOut" required min={r.mileage ?? 0} defaultValue={r.mileage ?? undefined} unit="km" width="w-24" labelClass="sr-only" />
                        <SubmitButton small>발급</SubmitButton>
                      </form>
                    ) : (
                      <Badge tone="warn">발급 전</Badge>
                    )
                  ) : (
                    <span className="ml-auto flex items-center gap-2">
                      <span className="text-xs text-[var(--muted)]">{r.stNo}</span>
                      <b className="tabular-nums">{won(r.totalWon ?? 0)}</b>
                      <Link href={`/repairs/${r.roId}/statement`} className={buttonClass("secondary", true)}>
                        인쇄
                      </Link>
                      <Link href={`/repairs/${r.roId}/delivery`} className={buttonClass("secondary", true)}>
                        출고
                      </Link>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>발급할 정비점검명세서가 없습니다.</Empty>
          )}
          {sts.length > FIRST && <MoreRows hidden={sts.length - FIRST} unit="대" />}

          <h3 className="mb-1 mt-4 text-xs font-semibold text-[var(--muted)]">거래명세서(업체)</h3>
          {biz.some((b) => b.trade.length) ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {biz
                .filter((b) => b.trade.length)
                .map((b) => {
                  const all = b.trade.filter((d) => d.tradeOn === today || !d.sentOn || d.resend);
                  const show = all.slice(0, 3);
                  return (
                    <li key={b.customerId} className="py-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/money/accounts/${b.customerId}/trade`} className="font-medium text-[var(--accent)]">
                          {b.name}
                        </Link>
                        {b.unsent > 0 ? <Badge tone="warn">안 준 것 {b.unsent}장</Badge> : <Badge tone="ok">모두 줌</Badge>}
                        {b.waiting > 0 && <Badge>확인 기다림 {b.waiting}장</Badge>}
                      </div>
                      {show.length > 0 && (
                        <ul className="mt-1 grid gap-0.5 pl-3 text-xs">
                          {show.map((d) => (
                            <li key={d.id} className="flex flex-wrap items-center gap-2">
                              <Link href={`/money/accounts/trade-docs/${d.id}`} className="text-[var(--accent)]">
                                {d.noText}
                              </Link>
                              <span className="text-[var(--muted)]">
                                {md(d.tradeOn)} · {d.count}대
                              </span>
                              <b className="tabular-nums">{won(d.totalWon)}</b>
                              {d.tradeOn === today ? <Badge>오늘(작성 중)</Badge> : d.resend ? <Badge tone="warn">고쳐서 다시 줄 것</Badge> : d.sentOn ? <Badge>{CONFIRM_STATE_LABEL[d.confirm]}</Badge> : null}
                            </li>
                          ))}
                          {all.length > show.length && (
                            <li>
                              <Link href={`/money/accounts/${b.customerId}/trade`} className="text-[var(--muted)] hover:underline">
                                외 {all.length - show.length}장
                              </Link>
                            </li>
                          )}
                        </ul>
                      )}
                    </li>
                  );
                })}
            </ul>
          ) : (
            <Empty>최근 거래명세서가 없습니다.</Empty>
          )}
        </Card>

        {/* 2. 고객 미수: 개인·보험 건 고객 몫·건별로 받는 업체(청구서별 업체 외상은 아래 업체 청구서에서). 줄을 누르면 그 자리에서 수납 칸이 펼쳐진다 */}
        <Card id="ar" title="고객 미수" help={{ kind: "panel", id: "money.ar" }}>
          {car.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {car.map((r, i) => (
                <li key={r.roId} {...more(i)} className="py-1.5">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0">{r.who}</span>
                      {r.insurance && <Badge>보험 고객 몫</Badge>}
                      {r.credit && <Badge>업체 외상</Badge>}
                      {r.days != null && <Badge tone={!r.credit && r.days >= dunDays ? "danger" : "neutral"}>출고 {r.days}일</Badge>}
                      {r.promisedOn && <span className="text-xs">약속 {md(r.promisedOn)}</span>}
                      <span className="ml-auto flex items-center gap-2">
                        <b className="tabular-nums">{won(r.remain)}</b>
                        {r.paid > 0 && <span className="text-xs text-[var(--muted)]">받음 {won(r.paid)}</span>}
                        <span className={buttonClass(receiver ? "primary" : "secondary", true)}>{receiver ? "수납" : "보기"}</span>
                      </span>
                    </summary>
                    {receiver ? (
                      <form action={paymentAction} className={formBox}>
                        <input type="hidden" name="roId" value={r.roId} />
                        <input type="hidden" name="intent" value="pay" />
                        <input type="hidden" name="back" value="/money" />
                        <input type="hidden" name="payerName" value={r.who.split(" ")[0]} />
                        <InlineAmount help="money.amount" name="amountWon" required defaultValue={r.remain} />
                        <InlineDate help="money.receivedOn" name="receivedOn" required defaultValue={today} max={today} />
                        <InlineSelect help="money.method" name="method" required defaultValue="card" options={opts(PAY_IN_METHODS)} />
                        <InlineSelect help="money.receiptKind" name="receiptKind" required defaultValue="card_slip" options={opts(RECEIPT_KINDS)} />
                        <InlineText help="money.receiptNo" name="receiptNo" />
                        <InlineText help="money.note" name="note" grow />
                        <SubmitButton small>수납 적기</SubmitButton>
                        <Link href={`/money/ro/${r.roId}`} className="text-xs text-[var(--accent)]">
                          받은 내역·독촉 기록
                        </Link>
                      </form>
                    ) : (
                      <p className={formBox}>
                        <Link href={`/money/ro/${r.roId}`} className="text-[var(--accent)]">
                          받은 내역 보기
                        </Link>
                      </p>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>고객 미수가 없습니다.</Empty>
          )}
          {car.length > FIRST && <MoreRows hidden={car.length - FIRST} />}
        </Card>

        {/* 4. 보험 청구: 청구 전 → 청구함(입금 대기). 청구·입금 확인은 줄을 눌러 그 자리에서, 앞 단계(접수·손해사정·승인 범위)는 보험 청구 화면에서 */}
        <Card id="insurer" title="보험 청구" help={{ kind: "panel", id: "money.insurer" }}>
          <h3 className="mb-1 text-xs font-semibold text-[var(--muted)]">청구 전</h3>
          {claims.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {claims.map((c, i) => {
                const row = (
                  <>
                    <span><Plate v={c.plateNo} /></span>
                    <span className="text-[var(--muted)]">{c.insurer}</span>
                    <Badge tone={c.ready ? "warn" : "neutral"}>{c.ready ? "청구할 때" : CLAIM_STATUS_LABEL[c.status]}</Badge>
                    {c.ready && c.insurerDue != null && <b className="ml-auto tabular-nums">{won(c.insurerDue)}</b>}
                  </>
                );
                return (
                  <li key={`${c.roId}-${c.seq}`} {...more(i)} className="py-1.5">
                    {c.ready && can(user, "claim.desk") ? (
                      <details>
                        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                          {row}
                          <span className={buttonClass("primary", true)}>청구</span>
                        </summary>
                        <form action={claimAction} className={formBox}>
                          <input type="hidden" name="roId" value={c.roId} />
                          <input type="hidden" name="seq" value={c.seq} />
                          <input type="hidden" name="intent" value="claim" />
                          <input type="hidden" name="back" value="/money" />
                          <div className="w-full">
                            <CheckGroup help="claim.docs" name="docs" options={opts(CLAIM_DOCS)} allLabel="모두" />
                          </div>
                          <InlineAmount help="claim.claimedWon" name="claimedWon" required defaultValue={c.insurerDue ?? undefined} />
                          <SubmitButton small>청구 적기</SubmitButton>
                        </form>
                      </details>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {row}
                        <Link href={`/repairs/${c.roId}/claim${c.seq > 1 ? `?c=${c.seq}` : ""}`} className={`${buttonClass("secondary", true)} ml-auto`}>
                          {c.status === "scoped" ? "출고 뒤 청구" : "다음 단계"}
                        </Link>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>청구할 보험 건이 없습니다.</Empty>
          )}
          <h3 className="mb-1 mt-4 text-xs font-semibold text-[var(--muted)]">입금 기다림</h3>
          {iar.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {iar.map((r) => (
                <li key={r.docNo} className="py-1.5">
                  <details>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                      <span><Plate v={r.plateNo} /></span>
                      <span className="text-[var(--muted)]">{r.insurer}</span>
                      <Badge tone={r.days >= dunDays ? "danger" : "neutral"}>청구 {r.days}일</Badge>
                      {r.dunnedOn && <span className="text-xs">독촉 {md(r.dunnedOn)}</span>}
                      <span className="ml-auto flex items-center gap-2">
                        <b className="tabular-nums">{won(r.claimedWon)}</b>
                        <span className={buttonClass(can(user, "claim.money") ? "primary" : "secondary", true)}>{can(user, "claim.money") ? "입금 확인" : "보기"}</span>
                      </span>
                    </summary>
                    {can(user, "claim.money") ? (
                      <form action={claimAction} className={formBox}>
                        <input type="hidden" name="roId" value={r.roId} />
                        <input type="hidden" name="seq" value={r.seq} />
                        <input type="hidden" name="intent" value="paid" />
                        <input type="hidden" name="back" value="/money" />
                        <InlineDate help="claim.paidOn" name="paidOn" required defaultValue={today} max={today} />
                        <InlineAmount help="claim.paidWon" name="paidWon" required defaultValue={r.claimedWon} />
                        <InlineText help="claim.cutReason" name="cutReason" grow />
                        <SubmitButton small>입금 확인</SubmitButton>
                        <Link href={`/repairs/${r.roId}/claim`} className="text-xs text-[var(--accent)]">
                          청구 내용·독촉
                        </Link>
                      </form>
                    ) : (
                      <p className={formBox}>
                        <Link href={`/repairs/${r.roId}/claim`} className="text-[var(--accent)]">
                          청구 내용 보기
                        </Link>
                      </p>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>입금 기다리는 보험 청구가 없습니다.</Empty>
          )}
        </Card>

        {/* 3. 업체 청구서: 임시(작성 중)·발행 대기 → 발행 → 입금. 업체 이름은 그 업체 첫 줄에만 */}
        <Card id="bills" title="업체 청구서" help={{ kind: "panel", id: "money.bills" }} wide>
          {biz.some((b) => b.drafts.length || b.bills.length) ? (
            <div className="overflow-x-auto">
              <table className="zebra w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2 font-medium">업체</th>
                    <th className="pr-2 font-medium">청구서</th>
                    <th className="pr-2 font-medium">청구 기간</th>
                    <th className="pr-2 text-right font-medium">대수</th>
                    <th className="pr-2 text-right font-medium">청구 금액</th>
                    <th className="pr-2 text-right font-medium">남은 금액</th>
                    <th className="pr-2 font-medium">날짜</th>
                    <th className="font-medium" aria-label="할 일" />
                  </tr>
                </thead>
                <tbody>
                  {biz.flatMap((b) => {
                    const rows = [
                      ...b.bills.map((x) => ({ key: x.id, kind: "bill" as const, x })),
                      ...b.drafts.map((d) => ({ key: `${b.customerId}-${d.from}`, kind: "draft" as const, d })),
                    ];
                    return rows.map((r, i) => (
                      <tr key={r.key}>
                        <td className="whitespace-nowrap py-1.5 pr-2">{i === 0 ? b.name : ""}</td>
                        {r.kind === "bill" ? (
                          <>
                            <td className="whitespace-nowrap pr-2">
                              <Link href={`/money/accounts/bills/${r.x.id}`} className="text-[var(--accent)]">
                                {r.x.docNo}
                              </Link>
                            </td>
                            <td className="whitespace-nowrap pr-2 tabular-nums">{r.x.from && r.x.to ? `${md(r.x.from)}~${md(r.x.to)}` : ""}</td>
                            <td className="pr-2 text-right tabular-nums">{r.x.count || ""}</td>
                            <td className="whitespace-nowrap pr-2 text-right tabular-nums">{won(r.x.totalWon)}</td>
                            <td className="whitespace-nowrap pr-2 text-right font-semibold tabular-nums">{won(r.x.remain)}</td>
                            <td className="whitespace-nowrap pr-2 text-xs">
                              {r.x.dueOn ? `받을 날 ${md(r.x.dueOn)}` : ""} {r.x.overdue && <Badge tone="danger">연체</Badge>}
                            </td>
                            <td>
                              {receiver && (
                                <details>
                                  <summary className={`${buttonClass("primary", true)} list-none`}>입금</summary>
                                  <form action={billAction} className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                    <input type="hidden" name="billId" value={r.x.id} />
                                    <input type="hidden" name="intent" value="pay" />
                                    <input type="hidden" name="back" value="/money" />
                                    <input type="hidden" name="payerName" value={b.name} />
                                    <InlineAmount help="bill.amount" name="amountWon" required defaultValue={r.x.remain} />
                                    <InlineDate help="bill.receivedOn" name="receivedOn" required defaultValue={today} max={today} />
                                    <InlineSelect help="bill.method" name="method" required defaultValue="transfer" options={opts(PAY_IN_METHODS)} />
                                    <SubmitButton small>입금 적기</SubmitButton>
                                  </form>
                                </details>
                              )}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="whitespace-nowrap pr-2">
                              <Link href={`/money/accounts/bills/draft?c=${b.customerId}&from=${r.d.from}`} className="hover:underline" title="임시 청구서 보기·고치기(차 빼기·제외)">
                                {r.d.state === "ready" ? <Badge tone="warn">발행 대기{r.d.waitDays > 0 ? ` ${r.d.waitDays}일` : ""}</Badge> : <Badge>임시</Badge>} <span className="text-xs text-[var(--accent)]">보기</span>
                              </Link>
                            </td>
                            <td className="whitespace-nowrap pr-2 tabular-nums">
                              {md(r.d.from)}~{md(r.d.to)}
                            </td>
                            <td className="pr-2 text-right tabular-nums">{r.d.lines.length}</td>
                            <td className="whitespace-nowrap pr-2 text-right tabular-nums">{won(r.d.totalWon)}</td>
                            <td className="pr-2" />
                            <td className="whitespace-nowrap pr-2 text-xs">발행 {md(r.d.issueOn)}</td>
                            <td>
                              {issuer && r.d.state === "ready" && (
                                <form action={issueDraftAction}>
                                  <input type="hidden" name="customerId" value={b.customerId} />
                                  <input type="hidden" name="from" value={r.d.from} />
                                  <input type="hidden" name="to" value={r.d.to} />
                                  <input type="hidden" name="back" value="/money" />
                                  <SubmitButton small>발행</SubmitButton>
                                </form>
                              )}
                            </td>
                          </>
                        )}
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>청구할 업체 외상이 없습니다.</Empty>
          )}
        </Card>

        {todo.length > 0 && (
          <Card id="todo" title="수납 기록 안 한 출고" help={{ kind: "panel", id: "money.unrecorded" }}>
            <ul className="divide-y divide-[var(--line)] text-sm">
              {todo.map((r) => (
                <li key={r.roId} className="flex flex-wrap items-center gap-2 py-1.5">
                  <Link href={`/money/ro/${r.roId}`} className="font-medium text-[var(--accent)]">
                    {r.docNo} <Plate v={r.plateNo} />
                  </Link>
                  <Badge tone="warn">출고 때 {PAY_IN_METHODS[r.method as keyof typeof PAY_IN_METHODS]}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {/* 5. 입금 전표 */}
        <Card title="입금 전표" help={{ kind: "panel", id: "money.recent" }} wide>
          <ListBar r={lr} bare />
          {lr.rows.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {lr.rows.map(({ p, roDocNo, plateNo, customerName }) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <span className="text-xs text-[var(--muted)] tabular-nums">{md(p.receivedOn)}</span>
                  <Link href={p.payer === "insurer" ? `/repairs/${p.repairOrderId}/claim` : `/money/ro/${p.repairOrderId}`} className="text-[var(--accent)]">
                    {p.docNo}
                  </Link>
                  {p.payer === "insurer" && <Badge tone="accent">보험사 {p.payerName}</Badge>}
                  <span>
                    {roDocNo} {customerName} <Plate v={plateNo} />
                  </span>
                  <span className={p.amountWon < 0 ? "text-[var(--danger)]" : "font-medium"}>{won(p.amountWon)}</span>
                  <Badge>{PAY_IN_METHODS[p.method as keyof typeof PAY_IN_METHODS]}</Badge>
                  <span className="text-xs text-[var(--muted)]">{p.payer === "insurer" ? p.note : RECEIPT_KINDS[p.receiptKind as keyof typeof RECEIPT_KINDS]}</span>
                  {p.reversalOf && <Badge tone="danger">취소 전표</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>조건에 맞는 입금 전표가 없습니다.</Empty>
          )}
          <ListPager r={lr} />
        </Card>
      </Panels>
    </>
  );
}
