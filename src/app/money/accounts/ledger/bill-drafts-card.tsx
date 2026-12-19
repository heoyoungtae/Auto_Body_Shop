import { Plate } from "@/app/_plate";
// 매출처 원장(한 업체)의 '청구할 것': 청구 기간별로 저절로 모인 외상 출고 — 발행·제외(대표 2026-12-04 한 업체 화면을 원장 조회 하나로)
import { Fragment } from "react";
import { MoreRows } from "../../../_more";
import { confirmRuleOf, confirmStatuses, CONFIRM_STATE_LABEL, isConfirmed, type ConfirmStatus } from "@/modules/money/ar-confirm";
import { seoulDateTime } from "@/modules/platform/time";
import Link from "@/app/_link";
import type { Db } from "@/db/client";
import { billDrafts } from "@/modules/money/bill-draft";
import type { CreditLine } from "@/modules/money/credit";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { inArray } from "drizzle-orm";
import { tradeDoc } from "@/db/schema";
import { creditLedger } from "@/modules/money/credit";
import { periodText, tradeDocNoText } from "@/modules/money/ledger-rules";
import { TRADE_COLS, tradeStatement } from "@/modules/money/trade-statement";
import { TextField } from "../../../_input";
import { SubmitButton } from "../../../_submit";
import { Badge, Card, Empty } from "../../../_ui";
import { deferLineAction, issueDraftAction } from "../actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const num = (n: number) => n.toLocaleString("ko-KR");
/** 청구한 것은 최근 이만큼(나머지는 보기 청구서별) */
const BILLED_MAX = 12;
/** 청구할 것 차가 많으면 처음 이만큼만 보이고 더보기(대표 2026-12-05) */
const DRAFT_FIRST = 10;

export async function BillDraftsCard({ db, id, canBill, today, q = "", asc = true, sortHref }: { db: Db; id: string; canBill: boolean; today: string; /** 조회 줄 찾기: 걸린 청구서만 펼친다(대표 2026-12-05) */ q?: string; /** 출고일시 오름차순(처음 값, 대표 2026-12-09 "기본 오름차순") */ asc?: boolean; /** 출고일시 머리를 누르면 갈 주소(정렬 뒤집기) */ sortHref: string }) {
  const basis = await loadLedgerBasis(db);
  const dr0 = await billDrafts(db, id);
  // 오름차순(처음, 대표 2026-12-09) · 출고일시 머리로 뒤집기. 기간도 차도 같은 차례, 같은 날은 출고 시각 차례
  const ord = (a: string, b: string) => (asc ? a.localeCompare(b) : b.localeCompare(a));
  const drafts = dr0.drafts.map((d) => ({ ...d, lines: [...d.lines].sort((a, b) => ord(a.deliveredAt, b.deliveredAt)) })).sort((a, b) => ord(a.from, b.from));
  const dr = { ...dr0, drafts, remindDays: basis.remindDays };
  let seen = 0;
  const firstOf = (n: number) => {
    const s0 = seen;
    seen += n;
    return s0;
  };
  const hiddenCars = Math.max(0, drafts.reduce((a, d) => a + d.lines.length, 0) - DRAFT_FIRST);
  const sort = { href: sortHref, asc };
  // 항목별 금액·차종은 거래명세서 계산 그대로(대표 2026-12-05 열: 순번·출고일자·차종·차량번호·항목별·공급가액·부가세·합계, 거래명세서 번호 링크는 둠)
  // 청구한 것(발행한 청구서, 취소 뺌): 접어 두고 펼치면 같은 칸(대표 2026-12-05 "청구할 것 아래에 청구한 것도, 접더라도")
  const cl = await creditLedger(db, id);
  const allIssued = cl.bills.filter((b) => !b.cancelledAt);
  const billedLines = cl.lines.filter((l) => !!l.billId && allIssued.some((b) => b.id === l.billId));
  const docIds = [...new Set(billedLines.map((l) => l.tradeDocId).filter((x): x is string => !!x))];
  const docNos = new Map((docIds.length ? await db.select().from(tradeDoc).where(inArray(tradeDoc.id, docIds)) : []).map((d) => [d.id, tradeDocNoText(d)]));
  // 조회 줄 찾기에 걸린 청구서만 펼친다(대표 2026-12-05). 오래돼 목록 밖이어도 걸리면 보인다
  const key = q.replace(/\s/g, "").toLowerCase();
  const hit = (b: (typeof allIssued)[number]) =>
    !!key && [b.docNo, b.taxInvoiceNo ?? "", ...billedLines.filter((l) => l.billId === b.id).flatMap((l) => [l.plateNo, l.roNo, l.statementNo, l.tradeDocId ? (docNos.get(l.tradeDocId) ?? "") : ""])].some((x) => x.replace(/\s/g, "").toLowerCase().includes(key));
  const hits = new Set(allIssued.filter(hit).map((b) => b.id));
  const issued = allIssued.filter((b, i) => i < BILLED_MAX || hits.has(b.id));
  const ids = [...dr.drafts.flatMap((d) => d.lines.map((l) => l.statementId)), ...billedLines.filter((l) => issued.some((b) => b.id === l.billId)).map((l) => l.statementId)];
  const view = ids.length ? await tradeStatement(db, id, { statementIds: ids }) : null;
  const rows = new Map((view?.rows ?? []).map((r) => [r.statementId, r]));
  // 테크베이는 차량번호를 누를 일이 없다(대표 2026-12-05)
  const techbay = view?.customer.portal === "techbay";
  // 업체 확인(대표 2026-12-05 확인 링크): 거래명세서마다면 기간별로 몇 장 확인했는지, 청구서마다면 청구서마다 상태
  const crule = await confirmRuleOf(db, id);
  const draftDocIds = dr.drafts.flatMap((d) => d.docs.map((x) => x.id).filter((x): x is string => !!x));
  const tConf = crule.by === "trade" ? await confirmStatuses(db, "trade", draftDocIds) : new Map();
  const bConf = crule.by === "bill" ? await confirmStatuses(db, "bill", issued.map((b) => b.id)) : new Map();
  return (
    <Card
      title="청구할 것"
      help={{ kind: "panel", id: "credit.drafts" }}
      actions={<span className="text-xs text-[var(--muted)]">청구 기간 {dr.periodLabel}</span>}
    >
      {issued.length > 0 && (
        <details className="mb-3 border-b border-[var(--line)] pb-2" open={hits.size > 0}>
          <summary className="cursor-pointer text-sm font-semibold">
            청구한 것 {issued.length}장
            <span className="ml-2 font-normal text-[var(--muted)]">
              남은 돈 {won(issued.reduce((a, b) => a + Math.max(0, b.remain), 0))}
              {allIssued.length > issued.length ? ` · 최근 ${BILLED_MAX}장(전부는 보기 '청구서별')` : ""}
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            {issued.map((b) => {
              const ls = billedLines.filter((l) => l.billId === b.id).sort((x, y) => ord(x.deliveredAt, y.deliveredAt)).map((l) => ({ ...l, tradeDocNo: l.tradeDocId ? (docNos.get(l.tradeDocId) ?? null) : null }));
              return (
                <details key={b.id} className="rounded-lg border border-[var(--line)] p-2.5" open={hits.has(b.id)}>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                    <Link href={`/money/accounts/bills/${b.id}`} className="font-semibold text-[var(--accent)]">
                      {b.docNo}
                    </Link>
                    <span className="tabular-nums">{b.periodFrom && b.periodTo ? periodText(b.periodFrom, b.periodTo) : `${b.ym} 출고분`}</span>
                    <span className="text-[var(--muted)]">· 발행 {b.issuedOn} · {ls.length}대</span>
                    {b.remain <= 0 ? (
                      <Badge tone="ok">다 받음</Badge>
                    ) : (
                      <Badge tone={b.dueOn < today ? "danger" : "warn"}>
                        남은 {won(b.remain)} · {b.dueOn}
                        {b.dueOn < today ? " 지남" : ""}
                      </Badge>
                    )}
                    {!b.sentOn && b.remain > 0 && <Badge tone="warn">업체 전달 전</Badge>}
                    {bConf.get(b.id) && <ConfirmBadge s={bConf.get(b.id)!} />}
                    {!b.taxInvoiceNo && <Badge tone="warn">세금계산서 번호 없음</Badge>}
                    <b className="ml-auto tabular-nums">{won(b.totalWon)}</b>
                  </summary>
                  <CarTable lines={ls} rows={rows} techbay={techbay} id={id} adjust={false} sort={sort} />
                </details>
              );
            })}
          </div>
        </details>
      )}
      {dr.drafts.length ? (
        <div className="space-y-3">
          {dr.drafts.map((d) => (
            <div key={d.from} id={`draft-${d.from}`} className="scroll-mt-20 rounded-lg border border-[var(--line)] p-2.5 target:ring-2 target:ring-[var(--accent)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-1.5 text-sm">
                  {/* 딱지도 눌러 임시 청구서 화면으로(대표 2026-12-09 "임시 안 눌러지는데?") */}
                  <Link href={`/money/accounts/bills/draft?c=${id}&from=${d.from}`} title="임시 청구서 보기·인쇄" className="hover:opacity-80">
                    {d.state === "ready" ? <Badge tone={d.waitDays >= dr.remindDays ? "danger" : "warn"}>발행 대기{d.waitDays ? ` ${d.waitDays}일` : ""}</Badge> : <Badge tone="accent">임시</Badge>}
                  </Link>
                  <Link href={`/money/accounts/bills/draft?c=${id}&from=${d.from}`} className="font-bold tabular-nums text-[var(--accent)]" title="임시 청구서 보기·인쇄">
                    {periodText(d.from, d.to)}
                  </Link>
                  <span className="text-[var(--muted)]">
                    · 거래명세서 {d.docs.length}장 · {d.lines.length}대
                  </span>
                  {crule.by === "trade" && d.docs.length > 0 && (() => {
                    const n = d.docs.filter((x) => x.id && isConfirmed(tConf.get(x.id)?.state ?? "none")).length;
                    const bad = d.docs.filter((x) => x.id && tConf.get(x.id)?.state === "dispute").length;
                    return <Badge tone={bad ? "danger" : n === d.docs.length ? "ok" : "warn"}>업체 확인 {n}/{d.docs.length}장{bad ? ` · 이의 ${bad}` : ""}</Badge>;
                  })()}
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
              <CarTable lines={d.lines} rows={rows} techbay={techbay} id={id} adjust={canBill} sort={sort} start={firstOf(d.lines.length)} />
              {d.state === "open" && <p className="mt-1 text-xs text-[var(--muted)]">발행할 날 {d.issueOn}(기간 끝 다음 첫 영업일)에 발행 대기가 되고 알림이 갑니다 · 받을 날 예정 {d.dueOn}</p>}
            </div>
          ))}
          {hiddenCars > 0 && <MoreRows hidden={hiddenCars} unit="대" />}
          {!canBill && <p className="text-xs text-[var(--muted)]">발행·제외는 회계 담당·대표가 합니다.</p>}
        </div>
      ) : (
        <Empty>청구할 외상 출고가 없습니다. 외상으로 출고하면 청구 기간별로 저절로 모입니다.</Empty>
      )}

    </Card>
  );
}

type Row = { carName: string; supplyWon: number; vatWon: number; amounts: Record<(typeof TRADE_COLS)[number]["key"], number> };
type Line = Pick<CreditLine, "statementId" | "statementNo" | "deliveredOn" | "deliveredAt" | "tradeDocId" | "roId" | "plateNo" | "totalWon" | "billDeferOn" | "billDeferNote"> & { tradeDocNo: string | null };

/** 차 한 대씩: 순번·출고일자·정비점검명세서(대표 2026-12-05 거래명세서에서 바꿈)·차종·차량번호·항목별 금액·공급가액·부가세·합계(대표 2026-12-05). adjust 면 줄 끝 제외 아이콘 */
function CarTable({ lines, rows, techbay, id, adjust, sort, start }: { lines: Line[]; rows: Map<string, Row>; techbay: boolean; id: string; adjust: boolean; sort: { href: string; asc: boolean }; /** 청구할 것 전체에서 이 표 첫 차의 차례(DRAFT_FIRST 넘으면 더보기로 숨김). 없으면 다 보임 */ start?: number }) {
  return (
      <div className="mt-1.5 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-[var(--muted)]">
              <tr className="text-right">
                <th className="py-1 pr-2 text-center font-medium">순번</th>
                <th className="pr-2 text-left font-medium">
                  <Link href={sort.href} scroll={false} className="hover:text-[var(--accent)]" title="누르면 차례를 뒤집습니다">
                    출고일시 {sort.asc ? "▲" : "▼"}
                  </Link>
                </th>
                <th className="pr-2 text-left font-medium">정비점검명세서</th>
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
            <tbody className="zebra divide-y divide-[var(--line)]">
              {lines.map((l, i) => {
                const t = rows.get(l.statementId);
                return (
                  <Fragment key={l.statementId}>
                  <tr className="text-right tabular-nums" {...(start != null && start + i >= DRAFT_FIRST ? { "data-more": "", hidden: true } : {})}>
                    <td className="py-1 pr-2 text-center">{i + 1}</td>
                    <td className="whitespace-nowrap pr-2 text-left tabular-nums">{l.deliveredAt.slice(5)}</td>
                    <td className="whitespace-nowrap pr-2 text-left text-xs">
                      <Link href={`/repairs/${l.roId}/statement?back=${encodeURIComponent(`/money/accounts/ledger?c=${id}`)}`} className="text-[var(--accent)]">
                        {l.statementNo}
                      </Link>
                    </td>
                    <td className="max-w-40 truncate pr-2 text-left" title={t?.carName ?? ""}>
                      {t?.carName}
                    </td>
                    <td className="whitespace-nowrap pr-2 text-left">
                      <Plate v={techbay ? (
                        l.plateNo
                      ) : (
                        <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                          {l.plateNo}
                        </Link>
                      )} />
                      {l.billDeferOn && (
                        <span className="ml-1 text-xs text-[var(--warn)]" title={l.billDeferNote ?? ""}>
                          제외: 다음 기간({l.billDeferNote})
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
                      {adjust &&
                        (l.billDeferOn ? (
                          <form action={deferLineAction}>
                            <input type="hidden" name="customerId" value={id} />
                            <input type="hidden" name="st" value={l.statementId} />
                            <input type="hidden" name="intent" value="undo" />
                            <button className="text-xs text-[var(--accent)]">되돌리기</button>
                          </form>
                        ) : (
                          <details className="text-xs">
                            <summary className="inline-flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" title="제외: 이 차를 이번 청구에서 빼고 다음 청구 기간으로" aria-label="제외: 이 차를 이번 청구에서 빼고 다음 청구 기간으로">
                              {/* 제외 아이콘(대표 2026-12-05: '빼기' 글자는 누르면 사라질 것 같아 보임 → 아이콘, 이름은 '제외') */}
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                                <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                                <circle cx="16" cy="6" r="2" />
                                <circle cx="10" cy="12" r="2" />
                                <circle cx="18" cy="18" r="2" />
                              </svg>
                            </summary>
                          </details>
                        ))}
                    </td>
                  </tr>
                  {/* 제외 줄(대표 2026-12-05 "화면 넘침, 아랫줄에 한 줄로"): 위 줄의 제외 아이콘을 열면 나온다 */}
                  {adjust && !l.billDeferOn && (
                    <tr className="hidden [tr:has(details[open])+&]:table-row">
                      <td colSpan={TRADE_COLS.length + 9} className="py-1.5">
                        <form action={deferLineAction} className="flex flex-wrap items-center justify-end gap-2">
                          <input type="hidden" name="customerId" value={id} />
                          <input type="hidden" name="st" value={l.statementId} />
                          <div className="min-w-60 flex-1 sm:max-w-md">
                            <TextField help="bill.deferReason" name="reason" required />
                          </div>
                          <SubmitButton variant="secondary">다음 기간으로 제외</SubmitButton>
                        </form>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
  );
}

/** 청구서 한 장의 업체 확인 상태 */
function ConfirmBadge({ s }: { s: ConfirmStatus }) {
  const tone = s.state === "dispute" ? "danger" : isConfirmed(s.state) ? "ok" : s.state === "none" ? "neutral" : "warn";
  return <Badge tone={tone}>{s.state === "waiting" && s.sentAt ? `링크 보냄(${seoulDateTime(s.sentAt)})` : CONFIRM_STATE_LABEL[s.state]}</Badge>;
}
