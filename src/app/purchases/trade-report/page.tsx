import { appPick } from "@/app/_pick-props";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import type { FieldHelpKey } from "@/modules/help/fields";
import { STOCK_KINDS, STOCK_UNITS, TRACK_MODES } from "@/modules/purchase/rules";
import { supplierOptions } from "@/modules/purchase/supplier";
import { previewTradeReport, TRADE_EXP_OPTIONS } from "@/modules/purchase/trade-report";
import { AssistForm } from "../../_assist";
import { HelpButton } from "../../_help-drawer";
import { requireUser, userMessage } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { QuoteFile } from "../../stock/import/quote-file";
import { SupplierPicker } from "../../stock/supplier-picker";
import { commitTradeAction, mergeTradeItemsAction, readTradeAction } from "./actions";
import { TradeLive } from "./trade-live";

const won = (n: number) => n.toLocaleString("ko-KR");
const box = "h-8 w-full min-w-24 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm outline-none focus:border-[var(--accent)]";
/** 지난 매입에 넣을 수 있는 구분(도료는 유효기간과 함께 입고 화면에서) */
const KINDS = (["consumable", "part"] as const).map((k) => [k, STOCK_KINDS[k]] as const);

/** 업체 거래보고(거래 장부) 엑셀로 지난 매입 넣기: 품목 등록 + 날짜별 발주서 + 그 날짜 입고 */
export default async function TradeReportPage({
  searchParams,
}: {
  searchParams: Promise<{
    f?: string;
    s?: string;
    error?: string;
    notice?: string;
  }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const owner = user.roles.includes("owner");
  const sups = await supplierOptions(db);
  let pv: Awaited<ReturnType<typeof previewTradeReport>> | null = null;
  let readError: string | undefined;
  if (q.f && owner) {
    try {
      pv = await previewTradeReport(db, q.f, q.s || null);
    } catch (e) {
      readError = userMessage(e);
    }
  }
  const head = (id: FieldHelpKey, label: string) => (
    <th className="py-1.5 pr-2 font-medium">
      <span className="inline-flex items-center gap-1">
        {label}
        <HelpButton topic={{ kind: "field", id }} name={label} />
      </span>
    </th>
  );
  const todoDays = pv?.days.filter((d) => !d.doneNo && d.action !== "skip") ?? [];
  const paidDays = todoDays.filter((d) => d.action !== "add").length;
  const sum = todoDays.reduce(
    (a, d) => ({
      supply: a.supply + d.supply,
      vat: a.vat + d.vat,
      total: a.total + d.total,
    }),
    { supply: 0, vat: 0, total: 0 },
  );
  const mergeRows = pv?.items.filter((r) => r.merge.length > 1) ?? [];
  const allSupply = pv?.days.reduce((a, d) => a + d.supply, 0) ?? 0;
  return (
    <>
      <PageTitle help="purchase.tradeReport">거래보고로 지난 매입 넣기</PageTitle>
      <ErrorBox message={q.error ?? readError} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {!owner ? (
        <p className="text-sm text-[var(--muted)]">지난 날짜로 승인·입고까지 한꺼번에 적는 일이라 대표만 합니다.</p>
      ) : !pv ? (
        <Card title="거래보고 올리기" help={{ kind: "panel", id: "purchase.tradeUpload" }}>
          <AssistForm id="trade-report-read" action={readTradeAction} className="flex flex-wrap items-start gap-3" guard={false}>
            <div className="min-w-72 flex-[1_1_22rem]">
              <SupplierPicker suppliers={sups} canCreate={can(user, "supplier.manage")} helpKey="trd.supplierId" />
            </div>
            <div className="min-w-72 flex-[1_1_22rem]">
              <QuoteFile helpKey="trd.file" />
            </div>
            <SubmitButton>읽기</SubmitButton>
          </AssistForm>
        </Card>
      ) : (
        <div className="space-y-4">
          {mergeRows.length > 0 && (
            <Card title={`겹친 품목 ${mergeRows.length}건`} help={{ kind: "panel", id: "purchase.tradeMerge" }}>
              <ul className="space-y-2 text-sm">
                {mergeRows.map((r) => (
                  <li key={r.key}>
                    <form action={mergeTradeItemsAction} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-confirm={`'${r.name}'과 짝이 맞은 품목 ${r.merge.length}개를 고른 품목 하나로 합칠까요?\n모든 기록(발주·견적·재고·단가)을 남길 품목으로 옮기고 나머지 품목은 지웁니다. 무엇을 합쳤는지는 변경 이력에 남습니다.`}>
                      <input type="hidden" name="path" value={q.f} />
                      <input type="hidden" name="supplierId" value={pv.supplier?.id ?? ""} />
                      <span>
                        업체 품명 <b>{r.name}</b> =
                      </span>
                      {r.merge.map((m, j) => (
                        <label key={m.id} className="inline-flex items-center gap-1">
                          <input type="hidden" name="ids" value={m.id} />
                          <input type="radio" data-assist="group" name="keep" value={m.id} defaultChecked={j === 0} className="size-4 accent-[var(--accent)]" />
                          <Link href={`/stock/${m.id}`} className="text-[var(--accent)]">
                            {m.name}
                          </Link>
                          <span className="text-xs text-[var(--muted)]">{m.docNos.join(", ")}</span>
                        </label>
                      ))}
                      <button type="submit" className="inline-flex h-8 items-center rounded-md border border-[var(--accent)] px-3 text-sm font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
                        고른 품목으로 합치기
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <AssistForm id="trade-report-commit" action={commitTradeAction} className="space-y-4" guard={false}>
          <input type="hidden" name="path" value={q.f} />
          {(pv.issues.length > 0 || pv.freeLines.length > 0) && (
            <Card title={`확인할 것 ${pv.issues.length + (pv.freeLines.length ? 1 : 0)}건`} help={{ kind: "panel", id: "purchase.tradeIssues" }}>
              <ul className="space-y-1 text-sm">
                {pv.issues.map((x, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2">
                    <span className="font-medium text-[var(--warn)]">⚠ {x.date === "전체" ? "전체" : x.date.slice(5)}</span>
                    {x.name && <span className="font-medium">{x.name}</span>}
                    <span>{x.msg}</span>
                  </li>
                ))}
                {pv.freeLines.length > 0 && (
                  <li className="flex flex-wrap gap-x-2">
                    <span className="font-medium text-[var(--muted)]">무상 {pv.freeLines.length}줄</span>
                    <span>금액 0원이라 0원으로 넣습니다: {pv.freeLines.join(", ")}</span>
                  </li>
                )}
              </ul>
            </Card>
          )}
          <input type="hidden" name="n" value={pv.items.length} />
          <TradeLive days={pv.days.map((d) => ({ date: d.date, done: !!d.doneNo, byItem: d.byItem }))} />
          <Card
            title="업체와 날짜별 합계"
            help={{ kind: "panel", id: "purchase.tradeDays" }}
            actions={
              <div className="w-full max-w-md">
                <SupplierPicker suppliers={sups} defaultValue={pv.supplier?.id ?? null} canCreate={can(user, "supplier.manage")} helpKey="trd.supplierId" required newName={pv.read.supplierName} />
                {!pv.supplier && pv.read.supplierName && <p className="mt-1 text-xs text-[var(--warn)]">파일의 업체 이름 &apos;{pv.read.supplierName}&apos;과 같은 협력업체가 없습니다. 골라 주세요.</p>}
              </div>
            }
          >
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="py-1.5 pr-2 font-medium">날짜</th>
                  <th className="py-1.5 pr-2 text-right font-medium">줄</th>
                  <th className="py-1.5 pr-2 text-right font-medium">공급가</th>
                  <th className="py-1.5 pr-2 text-right font-medium">부가세</th>
                  <th className="py-1.5 pr-2 text-right font-medium">합계</th>
                  <th className="py-1.5 pr-2 font-medium">업체 장부와</th>
                  {head("trd.dayAction", "처리")}
                </tr>
              </thead>
              <tbody>
                {pv.days.map((d) => (
                  <tr key={d.date} className="border-t border-[var(--line)]">
                    <td className="py-1.5 pr-2 whitespace-nowrap">{d.date}</td>
                    <td className="py-1.5 pr-2 text-right" data-day={d.date} data-k="lines">{d.lines}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums" data-day={d.date} data-k="supply">{won(d.supply)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums" data-day={d.date} data-k="vat">{won(d.vat)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums" data-day={d.date} data-k="total">{won(d.total)}</td>
                    <td className="py-1.5 pr-2">
                      {d.doneNo ? (
                        <Badge>이미 넣음 {d.doneNo}</Badge>
                      ) : d.readTotalWon == null ? (
                        <span className="text-xs text-[var(--muted)]">합계 없음</span>
                      ) : Math.abs(d.readTotalWon - d.total) <= 10 ? (
                        <Badge tone="ok">맞음</Badge>
                      ) : (
                        <Badge tone="warn">장부 {won(d.readTotalWon)}원</Badge>
                      )}
                      {d.dupLines > 0 && (
                        <Badge tone="warn">
                          기입력 {d.dupLines}줄 {d.dupNos.join(", ")}
                        </Badge>
                      )}
                    </td>
                    <td className="py-1.5 pr-2">
                      {!d.doneNo && (
                        <select data-assist="grid" name={`act_${d.date}`} aria-label={`${d.date} 처리`} defaultValue={d.action} className={`${box} max-w-xs`}>
                          <option value="add">넣기(낼 돈 생김)</option>
                          {pv.expenses.map((e) => (
                            <option key={e.id} value={e.id}>
                              품목·입고만 — {e.docNo} {e.on.slice(5)} {won(e.amountWon)}원로 이미 냄
                            </option>
                          ))}
                          <option value="skip">건너뜀(넣지 않음)</option>
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-[var(--line-strong)] font-medium">
                  <td className="py-1.5 pr-2">넣을 것</td>
                  <td className="py-1.5 pr-2 text-right" data-day="sum" data-k="lines">{todoDays.reduce((a, d) => a + d.lines, 0)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums" data-day="sum" data-k="supply">{won(sum.supply)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums" data-day="sum" data-k="vat">{won(sum.vat)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums" data-day="sum" data-k="total">{won(sum.total)}</td>
                  <td className="py-1.5 pr-2" colSpan={2}>
                    {pv.read.readSupplyWon != null && (pv.read.readSupplyWon === allSupply ? <Badge tone="ok">업체 전체 합계 맞음</Badge> : <Badge tone="warn">업체 전체 합계 {won(pv.read.readSupplyWon)}원</Badge>)}
                  </td>
                </tr>
              </tbody>
            </table>
            {pv.supplier && !pv.expenses.length && <p className="mt-2 text-xs text-[var(--muted)]">이 기간 {pv.supplier.name} 지출 결의 없음 · 모든 날짜에 낼 돈이 생깁니다.</p>}
            {pv.read.skipped > 0 && <p className="mt-2 text-xs text-[var(--warn)]">반품·수량 없는 줄 {pv.read.skipped}개는 읽지 않았습니다.</p>}
          </Card>
          {pv.supplier && pv.expenses.length > 0 && (
            <Card title={`이미 쓴 지출 결의 ${pv.expenses.length}건`} help={{ kind: "panel", id: "purchase.tradeExpenses" }}>
              {pv.expenses.length ? (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-[var(--muted)]">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">결의</th>
                      <th className="py-1.5 pr-2 font-medium">날짜</th>
                      <th className="py-1.5 pr-2 text-right font-medium">금액</th>
                      <th className="py-1.5 pr-2 font-medium">내용</th>
                      <th className="py-1.5 pr-2 font-medium">고른 날짜</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pv.expenses.map((e) => {
                      const on = pv.days.filter((d) => d.action === e.id);
                      return (
                        <tr key={e.id} className="border-t border-[var(--line)]">
                          <td className="py-1.5 pr-2">
                            <Link href={`/money/expenses/${e.id}`} className="text-[var(--accent)]">
                              {e.docNo}
                            </Link>
                          </td>
                          <td className="py-1.5 pr-2">{e.on}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">{won(e.amountWon)}</td>
                          <td className="py-1.5 pr-2">
                            {e.payeeName} · {e.purpose}
                          </td>
                          <td className="py-1.5 pr-2">{on.length ? on.map((d) => d.date.slice(5)).join(", ") : <span className="text-xs text-[var(--warn)]">맞는 날짜 없음 · 처리 칸에서 고르세요</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-[var(--muted)]">이 업체({pv.supplier.name})로 이 기간에 쓴 지출 결의가 없습니다. 모든 날짜를 넣으면 낼 돈이 생깁니다.</p>
              )}
            </Card>
          )}
          <Card title={`품명 ${pv.items.length}개`} help={{ kind: "panel", id: "purchase.tradeItems" }} wide>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="w-8 py-1 pr-1">
                      <input type="checkbox" data-assist="grid" data-trade-all="" defaultChecked aria-label="품명 모두 고르기" className="size-4 accent-[var(--accent)]" />
                    </th>
                    <th className="py-1 pr-2 font-medium">업체 품명</th>
                    {head("trd.item", "우리 품목")}
                    {head("trd.name", "새 품명")}
                    {head("trd.kind", "구분")}
                    {head("trd.expCategory", "지출 계정")}
                    {head("trd.trackMode", "관리 방식")}
                    {head("trd.unit", "단위")}
                  </tr>
                </thead>
                <tbody>
                  {pv.items.map((r, i) => (
                    <tr key={r.key} className="border-t border-[var(--line)] align-middle has-[input[data-trade-item]:not(:checked)]:opacity-50">
                      <td className="py-1 pr-1">
                        <input type="checkbox" data-assist="grid" name={`on${i}`} value="1" data-trade-item={r.key} defaultChecked aria-label={`${r.name} 넣기`} className="size-4 accent-[var(--accent)]" />
                      </td>
                      <td className="py-1 pr-2">
                        <input type="hidden" name={`k${i}`} value={r.key} />
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-medium">{r.name}</span>
                          <span className="text-xs text-[var(--muted)] tabular-nums">
                            {won(r.lastUnitWon)}원{r.times > 1 ? ` · ${r.times}번` : ""}
                            {r.freeTimes ? ` · 무상${r.times > 1 ? ` ${r.freeTimes}번` : ""}` : ""}
                          </span>
                          {r.match === "same" ? <Badge tone="ok">같은 품목</Badge> : r.match === "similar" ? <Badge tone="warn">비슷한 품목</Badge> : null}
                        </div>
                      </td>
                      <td className="py-1 pr-2">
                        <select data-assist="grid" name={`item${i}`} aria-label={`${r.name} 우리 품목`} defaultValue={r.match === "same" ? (r.itemId ?? "new") : "new"} className={`${box} min-w-40`}>
                          <option value="new">새 품목으로 등록</option>
                          {r.candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {r.expiryIds.includes(c.id) ? " (유효기간 관리)" : ""}
                            </option>
                          ))}
                        </select>
                        {r.expiryIds.length > 0 && (
                          <label className="mt-1 flex items-center gap-1 text-xs text-[var(--muted)]">
                            유효기간
                            <input data-assist="grid" {...appPick("date")} name={`expOn${i}`} aria-label={`${r.name} 유효기간`} className={`${box} w-auto min-w-0`} />
                          </label>
                        )}
                      </td>
                      <td className="py-1 pr-2">
                        <input data-assist="grid" name={`name${i}`} aria-label={`${r.name} 새 품명`} defaultValue={r.name} className={box} />
                      </td>
                      <td className="py-1 pr-2">
                        <select data-assist="grid" name={`kind${i}`} aria-label={`${r.name} 구분`} defaultValue={r.kind} className={box}>
                          {KINDS.map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1 pr-2">
                        <select data-assist="grid" name={`exp${i}`} aria-label={`${r.name} 지출 계정`} defaultValue={r.expCategory} className={box}>
                          {TRADE_EXP_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1 pr-2">
                        <select data-assist="grid" name={`track${i}`} aria-label={`${r.name} 관리 방식`} defaultValue={r.trackMode} className={box}>
                          {Object.entries(TRACK_MODES).map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1 pr-2">
                        <select data-assist="grid" name={`unit${i}`} aria-label={`${r.name} 단위`} defaultValue={r.unit} className={box}>
                          {STOCK_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton>
              선택 항목 넣기 · <span data-trade-count="">{todoDays.length ? `발주서 ${todoDays.length}장` : "넣을 것 없음"}</span>
              {paidDays ? ` (그중 ${paidDays}장은 낼 돈 없이)` : ""}
            </SubmitButton>
            <Link href="/purchases/trade-report" className="text-sm text-[var(--accent)]">
              다른 파일 올리기
            </Link>
          </div>
          </AssistForm>
        </div>
      )}
    </>
  );
}
