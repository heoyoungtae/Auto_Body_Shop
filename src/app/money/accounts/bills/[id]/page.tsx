import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { receiptPrefill } from "@/modules/bank/service";
import { billView } from "@/modules/money/credit";
import { billInvoice, invoiceWhen } from "@/modules/money/tax-invoice";
import { MARK_LABEL } from "@/modules/money/tax-invoice-rules";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { billSendDeadline, customerLedgerRule } from "@/modules/money/ledger-rules";
import { dotDate, tradeStatement } from "@/modules/money/trade-statement";
import { PAY_IN_METHODS, payTermLabel } from "@/modules/money/rules";
import { loadShopInfo, shopAddressLine } from "@/modules/platform/shop";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../../_assist";
import { DateField, NumberField, SelectField, TextField } from "../../../../_input";
import { requireUser } from "../../../../_lib/session";
import { SubmitButton } from "../../../../_submit";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../../../_ui";
import { PrintButton } from "../../../../reports/print-button";
import { billAction } from "../../actions";
import { TradeSheet } from "../../trade-sheet";
import { ConfirmBox } from "../../confirm-box";
import { SentMark, ShareButton } from "../../share-paper";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 거래처 청구서(BL): 인쇄해 업체에 보내고, 월 합계 세금계산서 번호와 입금을 적는다 */
export default async function BillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string; tx?: string; sub?: string; share?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래처 청구서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const { v, inv } = await billInvoice(db, id);
  // 업체 주문번호(테크베이 등)가 있으면 칸을 하나 더 둔다. 적용 단가표 이름은 청구서 위에(대표 결정 2026-12-01)
  const hasOrder = v.lines.some((l) => l.orderNo);
  const rateLabels = [...new Set(v.lines.map((l) => l.rateLabel?.replace(/ \(.*\)$/, "")).filter(Boolean))];
  const shop = await loadShopInfo(db);
  const today = seoulDate();
  // 통장 입금에서 열었으면 금액·날짜·입금자를 채운다
  const pre = q.tx ? await receiptPrefill(db, user, q.tx) : null;
  const live = !v.b.cancelledAt;
  const invWhen = invoiceWhen(inv, today);
  // 테크베이 양식 업체는 청구서도 거래명세서와 같은 양식(제목·기간·번호만 다름, 대표 2026-12-04)
  const basis = await loadLedgerBasis(db);
  const techbay = customerLedgerRule(v.c, basis).form === "techbay";
  // 일자별 소계: 설정 값, 화면에서 이번만 다르게(?sub=1|0)
  const daySub = q.sub === "1" ? true : q.sub === "0" ? false : basis.daySub;
  const tview = techbay ? await tradeStatement(db, v.c.id, { billId: v.b.id }) : null;
  const pf = v.b.periodFrom ?? `${v.b.ym}-01`;
  const pt = v.b.periodTo ?? new Date(Date.UTC(Number(v.b.ym.slice(0, 4)), Number(v.b.ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
  // 업체에 전달할 기한(설정 › 거래처 청구 '청구서 전달 기한')
  const sendBy = billSendDeadline(pt, basis.sendDay);
  const periodLine = pf === pt ? dotDate(pf) : `${dotDate(pf)} ~ ${dotDate(pt)}`;
  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="credit.bill"
          crumbs={[{ label: v.c.name, href: `/money/accounts/ledger?c=${v.c.id}` }]}
          sub={
            <>
              <Link href={`/money/accounts/${v.c.id}`} className="text-[var(--accent)]">
                {v.c.name} 거래처 원장
              </Link>{" "}
              · {v.b.ym} 출고분 · 받을 날 {v.b.dueOn}
            </>
          }
          actions={
            <div className="flex flex-wrap gap-3">
              {/* 단톡방 올리기(대표 2026-12-09 "테크베이 청구서도 마찬가지") */}
              {live && <ShareButton kind="bill" ids={[v.b.id]} fileName={`청구서_${v.b.docNo}`} title={`청구서 ${v.b.docNo}`} />}
              {techbay && (
                <Link href={`/money/accounts/bills/${v.b.id}?sub=${daySub ? "0" : "1"}`} className={buttonClass("secondary")} title="설정 › 돈·구매 기준 › 거래처 청구에서 기본값을 정합니다">
                  {daySub ? "일자별 소계 빼기" : "일자별 소계 넣기"}
                </Link>
              )}
              <PrintButton />
              <Link href={`/money/accounts/${v.c.id}/trade?bill=${v.b.id}`} className={buttonClass("secondary")}>
                거래명세서
              </Link>
            </div>
          }
        >
          청구서 {v.b.docNo}
        </PageTitle>
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
        <div className="mb-3 flex flex-wrap gap-2 text-sm">
          {v.b.cancelledAt ? <Badge>취소 — {v.b.cancelReason}</Badge> : v.remain <= 0 ? <Badge tone="ok">다 받음</Badge> : <Badge tone={v.b.dueOn < today ? "danger" : "warn"}>남은 {won(v.remain)}{v.b.dueOn < today ? " · 받을 날 지남" : ""}</Badge>}
          {v.b.sentOn ? (
            <SentMark kind="bill" id={v.b.id} on={v.b.sentOn} label="업체에 전달" />
          ) : (
            live && (
              <>
                <Badge tone={today > sendBy ? "danger" : "warn"}>업체에 {sendBy}까지 전달</Badge>
                {can(user, "money.close_month") && (
                  <form action={billAction} className="inline">
                    <input type="hidden" name="billId" value={v.b.id} />
                    <input type="hidden" name="intent" value="sent" />
                    <SubmitButton variant="secondary">업체에 전달함(오늘)</SubmitButton>
                  </form>
                )}
              </>
            )
          )}
          {live && <ConfirmBox db={db} kind="bill" docId={v.b.id} customerId={v.c.id} no={v.b.docNo} totalWon={v.b.totalWon} canSend={can(user, "money.view")} share={q.share} />}
          {inv.done ? <Badge tone="ok">세금계산서 {v.b.taxInvoiceNo} ({v.b.taxInvoiceOn})</Badge> : live && <Badge tone={invWhen === "late" ? "danger" : "warn"}>세금계산서 {MARK_LABEL[inv.mark]} · {inv.parts.find((p) => !p.no)?.ownDue}까지(법정 {inv.parts.find((p) => !p.no)?.legalDue})</Badge>}
        </div>
      </div>

      {/* 인쇄되는 청구서 */}
      <div id="share-root">
      {tview ? (
        <TradeSheet view={tview} title="청구서" docNo={v.b.docNo} period={periodLine} daySub={daySub} />
      ) : (
        <section data-share-paper className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-5 text-sm print:border-0 print:p-0">
        <h2 className="mb-4 text-center text-2xl font-bold tracking-widest">청 구 서</h2>
        <div className="mb-4 grid gap-4 md:grid-cols-2">
          <div>
            <p className="text-lg font-semibold">{v.c.name} 귀하</p>
            <p>사업자등록번호 {v.c.bizNo ?? "-"}</p>
            {v.c.contactName && <p>담당 {v.c.contactName}</p>}
            <p className="mt-2">
              청구 번호 {v.b.docNo} · 발행일 {v.b.issuedOn}
            </p>
            <p>
              청구 기간 {v.b.ym} · 결제 조건 {payTermLabel(v.b.payTerm, v.c.payDay)}
            </p>
            <p className="font-semibold">입금 기한 {v.b.dueOn}</p>
            {rateLabels.length > 0 && <p className="text-xs">적용 단가: {rateLabels.join(" · ")} (부가세 별도)</p>}
          </div>
          <div className="md:text-right">
            <p className="font-semibold">{shop.name || "(사업장 정보 미입력)"}</p>
            <p>사업자등록번호 {shop.bizNo || "-"} · 대표 {shop.ceo || "-"}</p>
            <p>{shopAddressLine(shop)}</p>
            <p>{shop.phone}</p>
          </div>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-y border-[var(--line-strong)] text-left">
              <th className="py-1.5 pr-2">출고일</th>
              <th className="pr-2">차량번호</th>
              <th className="pr-2">수리 번호</th>
              <th className="pr-2">정비명세서</th>
              {hasOrder && <th className="pr-2">업체 주문번호</th>}
              <th className="pr-2 text-right">공급가</th>
              <th className="pr-2 text-right">부가세</th>
              <th className="text-right">합계</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {v.lines.map((l) => (
              <tr key={l.statementId}>
                <td className="py-1.5 pr-2 tabular-nums">{l.deliveredOn}</td>
                <td className="pr-2">{l.plateNo}</td>
                <td className="pr-2">{l.roNo}</td>
                <td className="pr-2">{l.statementNo}</td>
                {hasOrder && <td className="pr-2">{l.orderNo ?? "—"}</td>}
                <td className="pr-2 text-right tabular-nums">{won(l.supplyWon)}</td>
                <td className="pr-2 text-right tabular-nums">{won(l.vatWon)}</td>
                <td className="text-right tabular-nums">{won(l.totalWon)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[var(--line-strong)] font-semibold">
              <td colSpan={hasOrder ? 5 : 4} className="py-2">
                합계 {v.lines.length}건
              </td>
              <td className="pr-2 text-right tabular-nums">{won(v.b.supplyWon)}</td>
              <td className="pr-2 text-right tabular-nums">{won(v.b.vatWon)}</td>
              <td className="text-right tabular-nums">{won(v.b.totalWon)}</td>
            </tr>
            {v.paid > 0 && (
              <tr>
                <td colSpan={hasOrder ? 7 : 6} className="text-right">
                  받은 금액
                </td>
                <td className="text-right tabular-nums">{won(v.paid)}</td>
              </tr>
            )}
            {v.paid > 0 && (
              <tr className="font-semibold">
                <td colSpan={hasOrder ? 7 : 6} className="text-right">
                  남은 금액
                </td>
                <td className="text-right tabular-nums">{won(v.remain)}</td>
              </tr>
            )}
          </tfoot>
        </table>
        {v.b.note && <p className="mt-3 whitespace-pre-line">{v.b.note}</p>}
        </section>
      )}
      </div>

      {live && (
        <div className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start print:hidden">
          <Card title="입금 적기" help={{ kind: "panel", id: "credit.pay" }}>
            {v.remain > 0 && can(user, "money.receive") ? (
              <AssistForm id={`bill-pay-${id}`} action={billAction} className="space-y-3">
                <input type="hidden" name="billId" value={id} />
                <input type="hidden" name="intent" value="pay" />
                {pre && <input type="hidden" name="tx" value={q.tx} />}
                <NumberField help="bill.amount" name="amountWon" unit="원" required min={1} max={v.remain} defaultValue={pre?.amount ?? v.remain} from={pre?.from ?? `청구서 ${v.b.docNo} 남은 금액`} />
                <DateField help="bill.receivedOn" name="receivedOn" required defaultValue={pre?.on ?? today} quick={["today"]} />
                <SelectField help="bill.method" name="method" required defaultValue="transfer" options={Object.entries(PAY_IN_METHODS).map(([value, label]) => ({ value, label }))} />
                <TextField help="bill.payerName" name="payerName" defaultValue={pre?.payer || v.c.name} />
                <TextField help="bill.payNote" name="note" />
                <SubmitButton>입금 적기(수리 건별 입금 전표)</SubmitButton>
              </AssistForm>
            ) : (
              <p className="text-sm text-[var(--muted)]">{v.remain > 0 ? "입금은 수납 권한이 있는 사람이 적습니다." : "다 받았습니다."}</p>
            )}
            {v.pays.length > 0 && (
              <ul className="mt-3 divide-y divide-[var(--line)] text-xs">
                {v.pays.map((p) => (
                  <li key={p.id} className="flex flex-wrap gap-2 py-1">
                    <Link href={`/money/ro/${p.repairOrderId}`} className="text-[var(--accent)]">
                      {p.docNo}
                    </Link>
                    <span>{p.receivedOn}</span>
                    <b className="tabular-nums">{won(p.amountWon)}</b>
                    <span className="text-[var(--muted)]">{p.note}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="월 합계 세금계산서" help={{ kind: "panel", id: "credit.invoice" }}>
            {can(user, "money.close_month") ? (
              <AssistForm id={`bill-tax-${id}`} action={billAction} className="space-y-3">
                <input type="hidden" name="billId" value={id} />
                <input type="hidden" name="intent" value="invoice" />
                <table className="w-full text-xs">
                  <thead className="text-left text-[var(--muted)]">
                    <tr>
                      <th className="py-1 pr-2 font-medium">작성일자</th>
                      <th className="pr-2 text-right font-medium">공급가액</th>
                      <th className="pr-2 text-right font-medium">세액</th>
                      <th className="pr-2 font-medium">기한</th>
                      <th className="font-medium">승인번호</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {inv.parts.map((p) => (
                      <tr key={p.ym}>
                        <td className="py-1 pr-2 tabular-nums">{p.writeDate}</td>
                        <td className="pr-2 text-right tabular-nums">{won(p.supplyWon)}</td>
                        <td className="pr-2 text-right tabular-nums">{won(p.vatWon)}</td>
                        <td className={`pr-2 tabular-nums ${!p.no && today > p.legalDue ? "text-[var(--danger)]" : ""}`}>
                          {p.ownDue} <span className="text-[var(--muted)]">(법정 {p.legalDue.slice(5)})</span>
                        </td>
                        <td className="break-all">{p.no ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-xs text-[var(--muted)]">
                  표시 <b>{MARK_LABEL[inv.mark]}</b> · {inv.done ? "모두 냈습니다" : inv.why}
                  {inv.parts.length > 1 && " · 청구 기간이 달을 넘어 달마다 한 장씩 냅니다"}
                </p>
                {!inv.done && live && (
                  <a href={`/api/hometax-invoice?bill=${id}`} className={buttonClass("primary")} download>
                    홈택스 엑셀 내려받기
                  </a>
                )}
                <TextField help="bill.taxInvoiceNo" name="taxInvoiceNo" required defaultValue={v.b.taxInvoiceNo ?? ""} />
                <DateField help="bill.taxInvoiceOn" name="taxInvoiceOn" required defaultValue={v.b.taxInvoiceOn ?? today} quick={["today"]} />
                <SubmitButton variant="secondary">세금계산서 번호 저장</SubmitButton>
              </AssistForm>
            ) : (
              <p className="text-sm text-[var(--muted)]">세금계산서는 회계 담당·대표가 적습니다.</p>
            )}
          </Card>
          {can(user, "money.close_month") && v.pays.length === 0 && (
            <Card title="청구서 취소" help={{ kind: "panel", id: "credit.cancel" }}>
              <AssistForm id={`bill-cancel-${id}`} action={billAction} className="space-y-3">
                <input type="hidden" name="billId" value={id} />
                <input type="hidden" name="customerId" value={v.c.id} />
                <input type="hidden" name="intent" value="cancel" />
                <TextField help="bill.cancelReason" name="reason" required />
                <SubmitButton variant="secondary">청구서 취소</SubmitButton>
              </AssistForm>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
