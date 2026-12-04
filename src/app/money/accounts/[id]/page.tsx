import Link from "next/link";
import { counterpartOf } from "@/modules/money/ap-ledger";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { creditLedger } from "@/modules/money/credit";
import { tradeDocList } from "@/modules/money/trade-doc";
import { billDrafts } from "@/modules/money/bill-draft";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { periodText } from "@/modules/money/ledger-rules";
import { seoulDate } from "@/modules/platform/time";
import { TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../../_ui";
import { deferLineAction, issueDraftAction } from "../actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 거래처 원장(매출): 외상 출고 건·청구서·잔액. 청구 안 한 건을 골라 청구서 한 장으로 */
export default async function CreditLedgerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">매출처 원장은 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const docs = await tradeDocList(db, id);
  const r = await creditLedger(db, id);
  const basis = await loadLedgerBasis(db);
  const dr = { ...(await billDrafts(db, id)), remindDays: basis.remindDays };
  const today = seoulDate();
  const canBill = can(user, "money.close_month");
  const other = await counterpartOf(db, "customer", r.c.bizNo);
  return (
    <>
      <PageTitle
        help="credit.account"
        sub={`${r.c.bizNo ?? "사업자번호 없음"} · 결제 조건 ${r.term} · 잔액 ${won(r.summary.balance)}${r.summary.limit != null ? ` / 한도 ${won(r.summary.limit)}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={`/money/accounts/ledger?c=${id}`} className={buttonClass("secondary")}>
              원장 조회·인쇄
            </Link>
            <Link href={`/money/accounts/${id}/trade`} className={buttonClass("secondary")}>
              거래명세서 골라 뽑기
            </Link>
            <Link href={`/customers/${id}`} className={buttonClass("secondary")}>
              업체 정보·거래 조건
            </Link>
          </div>
        }
      >
        {r.c.name} 매출처
      </PageTitle>
      {other && (
        <p className="mb-3 text-sm">
          이 업체는 우리 매입처이기도 합니다:{" "}
          <Link href={other.href} className="text-[var(--accent)]">
            {other.name} {other.label}
          </Link>{" "}
          <span className="text-xs text-[var(--muted)]">(받을 돈과 낼 돈은 상계하지 않고 따로 봅니다)</span>
        </p>
      )}
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {r.c.kind !== "business" && <p className="mb-3 text-sm text-[var(--warn)]">지금은 개인 고객입니다. 외상 출고는 업체 고객만 할 수 있습니다.</p>}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <Card
          title="청구할 것"
          help={{ kind: "panel", id: "credit.drafts" }}
          actions={<span className="text-xs text-[var(--muted)]">청구 기간 {dr.periodLabel}</span>}
        >
          {dr.drafts.length ? (
            <div className="space-y-3">
              {dr.drafts.map((d) => (
                <div key={d.from} className="rounded-lg border border-[var(--line)] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm">
                      {d.state === "ready" ? <Badge tone={d.waitDays >= dr.remindDays ? "danger" : "warn"}>발행 대기{d.waitDays ? ` ${d.waitDays}일` : ""}</Badge> : <Badge>작성 중</Badge>}
                      <b className="tabular-nums">{periodText(d.from, d.to)}</b>
                      <span className="text-[var(--muted)]">
                        · 거래명세서 {d.docs.length}장 · {d.lines.length}대
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <b className="tabular-nums">{won(d.totalWon)}</b>
                      {canBill && d.state === "ready" && (
                        <form action={issueDraftAction}>
                          <input type="hidden" name="customerId" value={id} />
                          <input type="hidden" name="from" value={d.from} />
                          <input type="hidden" name="to" value={d.to} />
                          <SubmitButton>발행</SubmitButton>
                        </form>
                      )}
                    </span>
                  </div>
                  <div className="mt-1.5 overflow-x-auto">
                    <table className="w-full text-sm">
                      <tbody className="divide-y divide-[var(--line)]">
                        {d.lines.map((l) => (
                          <tr key={l.statementId}>
                            <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{l.deliveredOn.slice(5)}</td>
                            <td className="whitespace-nowrap pr-2 text-xs">
                              {l.tradeDocId ? (
                                <Link href={`/money/accounts/trade-docs/${l.tradeDocId}`} className="text-[var(--accent)]">
                                  {l.tradeDocNo}
                                </Link>
                              ) : (
                                "-"
                              )}
                            </td>
                            <td className="whitespace-nowrap pr-2">
                              <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                                {l.plateNo}
                              </Link>
                              {l.billDeferOn && (
                                <span className="ml-1 text-xs text-[var(--warn)]" title={l.billDeferNote ?? ""}>
                                  넘김({l.billDeferNote})
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap pr-2 text-right tabular-nums">{won(l.totalWon)}</td>
                            <td className="w-0 whitespace-nowrap text-right">
                              {canBill &&
                                (l.billDeferOn ? (
                                  <form action={deferLineAction}>
                                    <input type="hidden" name="customerId" value={id} />
                                    <input type="hidden" name="st" value={l.statementId} />
                                    <input type="hidden" name="intent" value="undo" />
                                    <button className="text-xs text-[var(--accent)]">되돌리기</button>
                                  </form>
                                ) : (
                                  <details className="text-xs">
                                    <summary className="cursor-pointer text-[var(--muted)]">빼기</summary>
                                    <form action={deferLineAction} className="mt-1 w-64 space-y-1 text-left">
                                      <input type="hidden" name="customerId" value={id} />
                                      <input type="hidden" name="st" value={l.statementId} />
                                      <TextField help="bill.deferReason" name="reason" required />
                                      <SubmitButton variant="secondary">다음 기간으로</SubmitButton>
                                    </form>
                                  </details>
                                ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {d.state === "open" && <p className="mt-1 text-xs text-[var(--muted)]">기간이 끝나면({d.to}) 발행 대기가 됩니다 · 받을 날 예정 {d.dueOn}</p>}
                </div>
              ))}
              {!canBill && <p className="text-xs text-[var(--muted)]">발행·빼기는 회계 담당·대표가 합니다.</p>}
            </div>
          ) : (
            <Empty>청구할 외상 출고가 없습니다. 외상으로 출고하면 청구 기간별로 저절로 모입니다.</Empty>
          )}
        </Card>
        <Card title="청구서" help={{ kind: "panel", id: "credit.bills" }}>
          {r.bills.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {r.bills.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/money/accounts/bills/${b.id}`} className="font-semibold text-[var(--accent)]">
                    {b.docNo}
                  </Link>
                  <span>{b.periodFrom && b.periodTo ? periodText(b.periodFrom, b.periodTo) : `${b.ym} 출고분`}</span>
                  <b className="tabular-nums">{won(b.totalWon)}</b>
                  {b.cancelledAt ? (
                    <Badge>취소</Badge>
                  ) : b.remain <= 0 ? (
                    <Badge tone="ok">다 받음</Badge>
                  ) : (
                    <Badge tone={b.dueOn < today ? "danger" : "warn"}>
                      남은 {won(b.remain)} · {b.dueOn}
                      {b.dueOn < today ? " 지남" : ""}
                    </Badge>
                  )}
                  {!b.cancelledAt && !b.taxInvoiceNo && <Badge tone="warn">세금계산서 번호 없음</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>아직 청구서가 없습니다.</Empty>
          )}
        </Card>
      </div>
      <div className="mt-4">
        <Card title="거래명세서(일자별)" help={{ kind: "panel", id: "credit.tradeDocs" }}>
          {docs.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">출고일</th>
                    <th className="pr-2">번호</th>
                    <th className="pr-2 text-right">대수</th>
                    <th className="pr-2 text-right">공급가액</th>
                    <th className="pr-2 text-right">합계</th>
                    <th>청구서</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td className="py-1.5 pr-2 tabular-nums">{d.tradeOn}</td>
                      <td className="pr-2">
                        <Link href={`/money/accounts/trade-docs/${d.id}`} className="text-[var(--accent)]">
                          {d.noText}
                        </Link>{" "}
                        {d.state === "open" && <Badge tone="warn">작성 중</Badge>}
                        {d.resend && <Badge tone="warn">다시 줄 것</Badge>}
                      </td>
                      <td className="pr-2 text-right tabular-nums">{d.count}</td>
                      <td className="pr-2 text-right tabular-nums">{won(d.supplyWon)}</td>
                      <td className="pr-2 text-right tabular-nums">{won(d.totalWon)}</td>
                      <td className="text-xs">
                        {d.billId ? (
                          <Link href={`/money/accounts/bills/${d.billId}`} className="text-[var(--accent)]">
                            {d.billNo}
                          </Link>
                        ) : (
                          "청구 전"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>아직 거래명세서가 없습니다. 외상으로 출고하면 출고일마다 저절로 생깁니다.</Empty>
          )}
        </Card>
      </div>
      <div className="mt-4">
        <Card title="외상 출고 건" help={{ kind: "panel", id: "credit.lines" }}>
          {r.lines.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">출고일</th>
                    <th className="pr-2">수리 건</th>
                    <th className="pr-2">정비명세서</th>
                    <th className="pr-2 text-right">금액</th>
                    <th className="pr-2 text-right">받음</th>
                    <th className="pr-2 text-right">남음</th>
                    <th className="pr-2">받을 날</th>
                    <th>청구서</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {[...r.lines].reverse().map((l) => (
                    <tr key={l.statementId}>
                      <td className="py-2 pr-2 tabular-nums">{l.deliveredOn}</td>
                      <td className="pr-2">
                        <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                          {l.roNo}
                        </Link>{" "}
                        {l.plateNo}
                      </td>
                      <td className="pr-2 text-xs">{l.statementNo}</td>
                      <td className="pr-2 text-right tabular-nums">{won(l.totalWon)}</td>
                      <td className="pr-2 text-right tabular-nums">{won(l.paid)}</td>
                      <td className={`pr-2 text-right tabular-nums ${l.remain > 0 && l.dueOn < today ? "font-bold text-[var(--danger)]" : ""}`}>{won(l.remain)}</td>
                      <td className="pr-2 text-xs">{l.remain > 0 ? l.dueOn : "-"}</td>
                      <td className="text-xs">
                        {l.billId ? (
                          <Link href={`/money/accounts/bills/${l.billId}`} className="text-[var(--accent)]">
                            {l.billNo}
                          </Link>
                        ) : (
                          "청구 안 함"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>외상으로 출고한 건이 없습니다. 출고 화면에서 수납 방법을 '외상'으로 고르면 여기 쌓입니다.</Empty>
          )}
        </Card>
      </div>
    </>
  );
}
