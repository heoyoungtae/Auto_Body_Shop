// 매출처 원장(한 업체)의 '청구할 것': 청구 기간별로 저절로 모인 외상 출고 — 발행·조율(대표 2026-12-04 한 업체 화면을 원장 조회 하나로)
import Link from "next/link";
import type { Db } from "@/db/client";
import { billDrafts } from "@/modules/money/bill-draft";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { periodText } from "@/modules/money/ledger-rules";
import { TRADE_COLS, tradeStatement } from "@/modules/money/trade-statement";
import { TextField } from "../../../_input";
import { SubmitButton } from "../../../_submit";
import { Badge, Card, Empty } from "../../../_ui";
import { deferLineAction, issueDraftAction } from "../actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const num = (n: number) => n.toLocaleString("ko-KR");

export async function BillDraftsCard({ db, id, canBill }: { db: Db; id: string; canBill: boolean }) {
  const basis = await loadLedgerBasis(db);
  const dr = { ...(await billDrafts(db, id)), remindDays: basis.remindDays };
  // 항목별 금액·차종은 거래명세서 계산 그대로(대표 2026-12-05 열: 순번·출고일자·차종·차량번호·항목별·공급가액·부가세·합계, 거래명세서 번호 링크는 둠)
  const ids = dr.drafts.flatMap((d) => d.lines.map((l) => l.statementId));
  const view = ids.length ? await tradeStatement(db, id, { statementIds: ids }) : null;
  const rows = new Map((view?.rows ?? []).map((r) => [r.statementId, r]));
  // 테크베이는 차량번호를 누를 일이 없다(대표 2026-12-05)
  const techbay = view?.customer.portal === "techbay";
  return (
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
                  <thead className="text-xs text-[var(--muted)]">
                    <tr className="text-right">
                      <th className="py-1 pr-2 text-center font-medium">순번</th>
                      <th className="pr-2 text-left font-medium">출고일자</th>
                      <th className="pr-2 text-left font-medium">거래명세서</th>
                      <th className="pr-2 text-left font-medium">차종</th>
                      <th className="pr-2 text-left font-medium">차량번호</th>
                      {TRADE_COLS.map((c) => (
                        <th key={c.key} className="whitespace-nowrap pr-2 font-medium">
                          {c.key === "other" ? "부품/기타" : c.label.split("\n")[0]}
                        </th>
                      ))}
                      <th className="pr-2 font-medium">공급가액</th>
                      <th className="pr-2 font-medium">부가세</th>
                      <th className="pr-2 font-medium">합계</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {d.lines.map((l, i) => {
                      const t = rows.get(l.statementId);
                      return (
                        <tr key={l.statementId} className="text-right tabular-nums">
                          <td className="py-1 pr-2 text-center">{i + 1}</td>
                          <td className="whitespace-nowrap pr-2 text-left">{l.deliveredOn.slice(5)}</td>
                          <td className="whitespace-nowrap pr-2 text-left text-xs">
                            {l.tradeDocId ? (
                              <Link href={`/money/accounts/trade-docs/${l.tradeDocId}`} className="text-[var(--accent)]">
                                {l.tradeDocNo}
                              </Link>
                            ) : (
                              "-"
                            )}
                          </td>
                          <td className="max-w-40 truncate pr-2 text-left" title={t?.carName ?? ""}>
                            {t?.carName}
                          </td>
                          <td className="whitespace-nowrap pr-2 text-left">
                            {techbay ? (
                              l.plateNo
                            ) : (
                              <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                                {l.plateNo}
                              </Link>
                            )}
                            {l.billDeferOn && (
                              <span className="ml-1 text-xs text-[var(--warn)]" title={l.billDeferNote ?? ""}>
                                조율: 다음 기간({l.billDeferNote})
                              </span>
                            )}
                          </td>
                          {TRADE_COLS.map((c) => (
                            <td key={c.key} className="whitespace-nowrap pr-2">
                              {t?.amounts[c.key] ? num(t.amounts[c.key]) : ""}
                            </td>
                          ))}
                          <td className="whitespace-nowrap pr-2">{t ? num(t.supplyWon) : ""}</td>
                          <td className="whitespace-nowrap pr-2">{t ? num(t.vatWon) : ""}</td>
                          <td className="whitespace-nowrap pr-2 font-medium">{num(l.totalWon)}</td>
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
                                  <summary className="inline-flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" title="조율: 이 차를 다음 청구 기간으로 넘기기" aria-label="조율: 이 차를 다음 청구 기간으로 넘기기">
                                    {/* 조율 아이콘(대표 2026-12-05: '빼기' 글자는 누르면 사라질 것 같아 보임) */}
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                                      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                                      <circle cx="16" cy="6" r="2" />
                                      <circle cx="10" cy="12" r="2" />
                                      <circle cx="18" cy="18" r="2" />
                                    </svg>
                                  </summary>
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
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {d.state === "open" && <p className="mt-1 text-xs text-[var(--muted)]">기간이 끝나면({d.to}) 발행 대기가 됩니다 · 받을 날 예정 {d.dueOn}</p>}
            </div>
          ))}
          {!canBill && <p className="text-xs text-[var(--muted)]">발행·조율은 회계 담당·대표가 합니다.</p>}
        </div>
      ) : (
        <Empty>청구할 외상 출고가 없습니다. 외상으로 출고하면 청구 기간별로 저절로 모입니다.</Empty>
      )}
    </Card>
  );
}
