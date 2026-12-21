import { Plate } from "@/app/_plate";
// 매출처 원장(대표 2026-12-04 "거래처 원장은 검색조건 조회를 통해 목록을 형성하고 출력할 수 있다").
// 제목 오른쪽 거래처 고르기(대표 2026-12-04), 그 아래 한 줄 조건(기간·보기·상태·찾기) → 조회. 인쇄하면 조건과 표만 나온다(A4 세로). 엑셀도 같은 칸.
// 한 업체를 고르면 이 화면이 그 업체 화면이다(대표 2026-12-04 "두 화면을 하나로"): 머리에 결제 조건·잔액·한도, 원장 아래 '청구할 것'(대표 2026-12-05 원장을 맨 위로, 둘 다 최신순·머리 눌러 뒤집기).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { counterpartOf } from "@/modules/money/ap-ledger";
import { creditLedger } from "@/modules/money/credit";
import { arLedger, DRAFT_STATE_LABEL, KIND_LABEL, LEDGER_STATES, LEDGER_VIEWS, ledgerCarText, normLedgerQuery, type LedgerQuery } from "@/modules/money/ar-ledger";
import { ledgerCustomers } from "@/modules/money/ledger-basis-store";
import { invoiceTodos } from "@/modules/money/tax-invoice";
import { seoulDate } from "@/modules/platform/time";
import { DateRangeField, MiniSelect, TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { LiveForm } from "../../../_live-form";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../../_ui";
import { PrintButton } from "../../../reports/print-button";
import { AutoSubmit } from "./auto-submit";
import { BillDraftsCard } from "./bill-drafts-card";
import { LedgerPhoneList } from "../../_ledger-phone";

const won = (n: number) => n.toLocaleString("ko-KR");
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
function qs(q: LedgerQuery, over: Partial<LedgerQuery> = {}) {
  const m = { ...q, ...over };
  const p = new URLSearchParams();
  if (m.customerId) p.set("c", m.customerId);
  p.set("from", m.from);
  p.set("to", m.to);
  if (m.view !== "ledger") p.set("view", m.view);
  if (m.state !== "all") p.set("state", m.state);
  if (m.q) p.set("q", m.q);
  return p.toString();
}
function lastDay(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
function prevYm(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
const th = "py-1.5 pr-2 font-medium";
const num = "pr-2 text-right tabular-nums whitespace-nowrap";

export default async function ArLedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams;
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">매출처 원장은 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const today = seoulDate();
  const q = normLedgerQuery(p, today);
  // 원장·청구할 것 차례: 처음은 오름차순(대표 2026-12-09 "목록 날짜 기본 오름차순으로"), '날짜'·'출고일시' 머리를 누르면 뒤집기
  const asc = p.sort !== "desc";
  const dasc = p.dsort !== "desc";
  const sortQs = (a: boolean, d: boolean) => `${a ? "" : "&sort=desc"}${d ? "" : "&dsort=desc"}`;
  const db = await getDb();
  const r = await arLedger(db, q);
  const ym = today.slice(0, 7);
  const quick = [
    { label: "이번 달", from: `${ym}-01`, to: today },
    { label: "지난달", from: `${prevYm(ym)}-01`, to: lastDay(prevYm(ym)) },
    { label: "올해", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
  const cname = q.customerId ? r.customers[0]?.name : "업체 전체";
  // 한 업체: 결제 조건·잔액·한도, 양쪽 거래 업체, 청구할 것
  const one = q.customerId && r.customers.length ? await creditLedger(db, q.customerId) : null;
  const other = one ? await counterpartOf(db, "customer", one.c.bizNo) : null;
  // 지금 낼 세금계산서(업체 확인·설정 '늦어도 ○일'에 따라). 한 장짜리 엑셀로 한꺼번에(대표 2026-12-05 "청구 발행 + 홈택스 엑셀")
  const taxNow = (await invoiceTodos(db, user, today)).filter((t) => t.when !== "soon");
  const keep = (skip: keyof LedgerQuery) =>
    Object.entries({ from: q.from, to: q.to, view: q.view, state: q.state, q: q.q, c: q.customerId ?? "" })
      .filter(([k, v]) => v && k !== (skip === "customerId" ? "c" : skip))
      .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)
      .concat(asc ? [] : [<input key="sort" type="hidden" name="sort" value="desc" />], dasc ? [] : [<input key="dsort" type="hidden" name="dsort" value="desc" />]);
  return (
    <>
      <div className="no-print print:hidden">
        <PageTitle
          help="credit.ledger"
          crumb={one ? one.c.name : "업체 전체"}
          sub={one ? `${one.c.bizNo ?? "사업자번호 없음"} · 결제 조건 ${one.term} · 잔액 ${won(one.summary.balance)}원${one.summary.limit != null ? ` / 한도 ${won(one.summary.limit)}원` : ""}` : undefined}
          actions={
            <>
              {taxNow.length > 0 && (
                <a href="/api/hometax-invoice" className={buttonClass(taxNow.some((t) => t.when === "late") ? "primary" : "secondary")} title={taxNow.map((t) => t.what).join("\n")} download>
                  세금계산서 {taxNow.length}건 홈택스 엑셀
                </a>
              )}
              <a href={`/api/ar-ledger?${qs(q)}`} className={buttonClass("secondary")}>
                엑셀로 받기
              </a>
              <PrintButton />
            </>
          }
        >
          <span className="inline-flex flex-wrap items-center gap-3">
            매출처 원장 조회
            <form method="get" className="inline-flex text-base font-normal">
              {keep("customerId")}
              <AutoSubmit>
                <MiniSelect help="ledger.customer" name="c" defaultValue={q.customerId ?? ""} placeholder="업체 전체" options={(await ledgerCustomers(db)).map((c) => ({ value: c.id, label: c.name }))} />
              </AutoSubmit>
            </form>
          </span>
        </PageTitle>
        <LiveForm className="ledger-bar mb-3 flex flex-wrap items-end gap-2 rounded-lg [&_.fld-label]:whitespace-nowrap !gap-2 border border-[var(--line)] bg-[var(--surface)] p-2.5">
          {q.customerId && <input type="hidden" name="c" value={q.customerId} />}
          {!asc && <input type="hidden" name="sort" value="desc" />}
          {!dasc && <input type="hidden" name="dsort" value="desc" />}
          <DateRangeField help="ledger.range" fromName="from" toName="to" from={q.from} to={q.to} />
          <span className="flex !flex-none items-center gap-0.5 text-sm">
            {quick.map((x) => (
              <Link key={x.label} href={`/money/accounts/ledger?${qs(q, { from: x.from, to: x.to })}`} className={`${buttonClass(q.from === x.from && q.to === x.to ? "primary" : "secondary")} !h-9 !px-2 !text-xs`}>
                {x.label}
              </Link>
            ))}
          </span>
          <span className="ledger-view flex !flex-none items-center">
            <MiniSelect help="ledger.view" name="view" defaultValue={q.view} options={opts(LEDGER_VIEWS)} />
          </span>
          {(q.view === "cars" || q.view === "bills") && (
            <span className="flex !flex-none items-center">
              <MiniSelect help="ledger.state" name="state" defaultValue={q.state} options={opts(LEDGER_STATES)} />
            </span>
          )}
          {/* 조회 단추 없이 바꾸면 바로(대표 2026-12-09) */}
          <span className="ledger-q !min-w-72 !flex-1 !flex-nowrap items-center">
            <TextField help="ledger.q" name="q" defaultValue={q.q} clearable />
          </span>
        </LiveForm>
        <ErrorBox message={p.error} />
        {p.notice && <Notice>{p.notice}</Notice>}
        {one && other && (
          <p className="mb-3 text-sm">
            이 업체는 우리 매입처이기도 합니다:{" "}
            <Link href={other.href} className="text-[var(--accent)]">
              {other.name} {other.label}
            </Link>{" "}
            <span className="text-xs text-[var(--muted)]">(상계하지 않고 따로 봅니다)</span>
          </p>
        )}
        {one && one.c.kind !== "business" && <p className="mb-3 text-sm text-[var(--warn)]">지금은 개인 고객입니다. 외상 출고는 업체 고객만 할 수 있습니다.</p>}
      </div>
      {/* 인쇄 머리 */}
      <div className="mb-2 hidden print:block">
        <h1 className="text-xl font-bold">매출처 원장 · {cname}</h1>
        <p className="text-xs">
          {q.from} ~ {q.to} · {LEDGER_VIEWS[q.view]}
          {(q.view === "cars" || q.view === "bills") && q.state !== "all" ? ` · ${LEDGER_STATES[q.state]}` : ""}
          {q.q ? ` · 찾기 '${q.q}'` : ""} · 뽑은 날 {today}
        </p>
      </div>
      <style>{"@media print { @page { size: A4 portrait; margin: 12mm; } }"}</style>
      {q.view === "ledger" && <LedgerTables r={r} all={!q.customerId} asc={asc} sortHref={`?${qs(q)}${sortQs(!asc, dasc)}`} />}
      {q.view === "cars" && <CarsTable r={r} all={!q.customerId} />}
      {q.view === "docs" && <DocsTable r={r} all={!q.customerId} />}
      {q.view === "bills" && <BillsTable r={r} all={!q.customerId} draftHref={(cid, from) => `/money/accounts/bills/draft?c=${cid}&from=${from}`} />}
      {/* 청구할 것은 원장 아래(대표 2026-12-05 "원장을 맨 위로"). 인쇄에는 나오지 않음 */}
      {one && (
        <div className="mt-4 print:hidden">
          <BillDraftsCard db={db} id={one.c.id} canBill={can(user, "money.close_month")} today={today} q={q.q} asc={dasc} sortHref={`?${qs(q)}${sortQs(asc, !dasc)}`} />
        </div>
      )}
    </>
  );

}

type R = Awaited<ReturnType<typeof arLedger>>;

function LedgerTables({ r, all, asc, sortHref }: { r: R; all: boolean; asc: boolean; sortHref: string }) {
  if (!r.blocks.length) return <Empty>이 기간에 거래가 없습니다.</Empty>;
  return (
    <div className="space-y-4">
      {r.blocks.map((b) => (
        <Card key={b.customerId} title={all ? b.name : "원장"} help={{ kind: "panel", id: "ledger.block" }} actions={<span className="text-xs text-[var(--muted)]">{b.bizNo ?? ""}</span>}>
          {/* 휴대폰은 두 줄 카드, 640px 이상·인쇄는 표(대표 2026-12-17 "화면 정리정돈") */}
          <LedgerPhoneList
            sort={
              <Link href={sortHref} scroll={false} title="누르면 차례를 뒤집습니다">
                날짜 {asc ? "▲" : "▼"}
              </Link>
            }
            rows={(asc ? b.entries : [...b.entries].reverse()).map((e) => ({ on: e.on, kind: KIND_LABEL[e.kind], no: e.no, href: e.href, memo: e.memo, amount: e.sale - e.pay, balance: e.kind === "bill" ? null : e.balance, dim: e.kind === "bill" }))}
            amountHead="합계"
            total={{ label: ledgerCarText(b) || "기간 합계", amount: b.sale, minus: ["입금", b.pay], balance: b.balance }}
          />
          <div className="overflow-x-auto max-sm:hidden print:block">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className={th}>
                    <Link href={sortHref} scroll={false} className="hover:text-[var(--accent)]" title="누르면 차례를 뒤집습니다">
                      날짜 {asc ? "▲" : "▼"}
                    </Link>
                  </th>
                  <th className={th}>구분</th>
                  <th className={th}>번호</th>
                  <th className={th}>적요</th>
                  <th className={`${th} text-right`}>부품비</th>
                  <th className={`${th} text-right`}>공임</th>
                  <th className={`${th} text-right`}>공급가액</th>
                  <th className={`${th} text-right`}>부가세</th>
                  <th className={`${th} text-right`}>합계</th>
                  <th className={`${th} text-right`}>입금</th>
                  <th className={`${th} text-right`}>잔액</th>
                </tr>
              </thead>
              <tbody className="zebra divide-y divide-[var(--line)]">
                {(asc ? b.entries : [...b.entries].reverse()).map((e, i) => (
                  <tr key={i} className={e.kind === "bill" ? "text-[var(--muted)]" : ""}>
                    <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{e.on}</td>
                    <td className="whitespace-nowrap pr-2">{KIND_LABEL[e.kind]}</td>
                    <td className="whitespace-nowrap pr-2 text-xs">
                      {e.href && e.no ? (
                        <Link href={e.href} className="text-[var(--accent)]">
                          {e.no}
                        </Link>
                      ) : (
                        e.no
                      )}
                    </td>
                    <td className="pr-2">{e.memo}</td>
                    <td className={num}>{e.kind === "sale" ? won(e.parts) : ""}</td>
                    <td className={num}>{e.kind === "sale" ? won(e.labor) : ""}</td>
                    <td className={num}>{e.supply ? won(e.supply) : ""}</td>
                    <td className={num}>{e.vat ? won(e.vat) : ""}</td>
                    <td className={num}>{e.sale ? won(e.sale) : ""}</td>
                    <td className={num}>{e.pay ? won(e.pay) : ""}</td>
                    <td className={`${num} font-medium`}>{e.kind === "bill" ? "" : won(e.balance)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td colSpan={3} className="py-1.5 pr-2">
                    기간 합계
                  </td>
                  <td className="pr-2">{ledgerCarText(b)}</td>
                  <td className={num}>{won(b.parts)}</td>
                  <td className={num}>{won(b.labor)}</td>
                  <td className={num}>{won(b.supply)}</td>
                  <td className={num}>{won(b.vat)}</td>
                  <td className={num}>{won(b.sale)}</td>
                  <td className={num}>{won(b.pay)}</td>
                  <td className={num}>{won(b.balance)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      ))}
      {all && r.blocks.length > 1 && (
        <p className="text-right text-sm font-semibold tabular-nums">
          전체 · 이월 {won(r.total.carry)} · 부품비 {won(r.total.parts)} · 공임 {won(r.total.labor)} · 공급가액 {won(r.total.supply)} · 부가세 {won(r.total.vat)} · 합계 {won(r.total.sale)} · 입금 {won(r.total.pay)} · 잔액 {won(r.total.balance)}원
        </p>
      )}
    </div>
  );
}

function CarsTable({ r, all }: { r: R; all: boolean }) {
  if (!r.cars.length) return <Empty>조건에 맞는 차가 없습니다.</Empty>;
  const sum = (k: "partsWon" | "laborWon" | "supplyWon" | "vatWon" | "totalWon" | "paid" | "remain") => r.cars.reduce((s, l) => s + l[k], 0);
  // 열(대표 2026-12-09 "출고일시. 차량번호 옆에 차종. 공급가액, 부가세, 합계금액")
  return (
    <Card title={`차량별 ${r.cars.length}대`} help={{ kind: "panel", id: "ledger.cars" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>출고일시</th>
              {all && <th className={th}>업체</th>}
              <th className={th}>차량번호</th>
              <th className={th}>차종</th>
              <th className={th}>거래명세서</th>
              <th className={`${th} text-right`}>부품비</th>
              <th className={`${th} text-right`}>공임</th>
              <th className={`${th} text-right`}>공급가액</th>
              <th className={`${th} text-right`}>부가세</th>
              <th className={`${th} text-right`}>합계금액</th>
              <th className={`${th} text-right`}>받음</th>
              <th className={`${th} text-right`}>남음</th>
              <th className={th}>받을 날</th>
              <th className={th}>청구서</th>
            </tr>
          </thead>
          <tbody className="zebra divide-y divide-[var(--line)]">
            {r.cars.map((l) => (
              <tr key={l.statementId}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{l.deliveredAt}</td>
                {all && <td className="pr-2">{l.customerName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                    <Plate v={l.plateNo} />
                  </Link>
                </td>
                <td className="max-w-56 truncate pr-2 text-xs" title={l.carName}>
                  {l.carName || "-"}
                </td>
                <td className="whitespace-nowrap pr-2 text-xs">
                  {l.tradeDocId ? (
                    <Link href={`/money/accounts/trade-docs/${l.tradeDocId}`} className="text-[var(--accent)]">
                      {l.tradeDocNo}
                    </Link>
                  ) : (
                    "-"
                  )}
                </td>
                <td className={num}>{won(l.partsWon)}</td>
                <td className={num}>{won(l.laborWon)}</td>
                <td className={num}>{won(l.supplyWon)}</td>
                <td className={num}>{won(l.vatWon)}</td>
                <td className={`${num} font-medium`}>{won(l.totalWon)}</td>
                <td className={num}>{won(l.paid)}</td>
                <td className={`${num} ${l.remain > 0 && l.dueOn < r.today ? "font-bold text-[var(--danger)]" : ""}`}>{won(l.remain)}</td>
                <td className="whitespace-nowrap pr-2 text-xs">{l.remain > 0 ? l.dueOn : "-"}</td>
                <td className="whitespace-nowrap text-xs">
                  {l.billId ? (
                    <Link href={`/money/accounts/bills/${l.billId}`} className="text-[var(--accent)]">
                      {l.billNo}
                    </Link>
                  ) : (
                    "청구 전"
                  )}
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td colSpan={all ? 5 : 4} className="py-1.5 pr-2">
                합계
              </td>
              <td className={num}>{won(sum("partsWon"))}</td>
              <td className={num}>{won(sum("laborWon"))}</td>
              <td className={num}>{won(sum("supplyWon"))}</td>
              <td className={num}>{won(sum("vatWon"))}</td>
              <td className={num}>{won(sum("totalWon"))}</td>
              <td className={num}>{won(sum("paid"))}</td>
              <td className={num}>{won(sum("remain"))}</td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DocsTable({ r, all }: { r: R; all: boolean }) {
  if (!r.docs.length) return <Empty>이 기간에 거래명세서가 없습니다. 외상으로 출고하면 출고일마다 저절로 생깁니다.</Empty>;
  const sum = (k: "count" | "partsWon" | "laborWon" | "supplyWon" | "vatWon" | "totalWon") => r.docs.reduce((s, d) => s + d[k], 0);
  return (
    <Card title={`거래명세서별 ${r.docs.length}장`} help={{ kind: "panel", id: "credit.tradeDocs" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>출고일</th>
              {all && <th className={th}>업체</th>}
              <th className={th}>번호</th>
              <th className={`${th} text-right`}>대수</th>
              <th className={`${th} text-right`}>부품비</th>
              <th className={`${th} text-right`}>공임</th>
              <th className={`${th} text-right`}>공급가액</th>
              <th className={`${th} text-right`}>부가세</th>
              <th className={`${th} text-right`}>합계</th>
              <th className={th}>청구서</th>
              <th className={th}>업체에 줌</th>
            </tr>
          </thead>
          <tbody className="zebra divide-y divide-[var(--line)]">
            {r.docs.map((d) => (
              <tr key={d.id}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{d.tradeOn}</td>
                {all && <td className="pr-2">{d.customerName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={`/money/accounts/trade-docs/${d.id}`} className="text-[var(--accent)]">
                    {d.noText}
                  </Link>{" "}
                  {d.state === "open" && <Badge tone="warn">작성 중</Badge>}
                  {d.resend && <Badge tone="warn">다시 줄 것</Badge>}
                </td>
                <td className={num}>{d.count}</td>
                <td className={num}>{won(d.partsWon)}</td>
                <td className={num}>{won(d.laborWon)}</td>
                <td className={num}>{won(d.supplyWon)}</td>
                <td className={num}>{won(d.vatWon)}</td>
                <td className={num}>{won(d.totalWon)}</td>
                <td className="whitespace-nowrap text-xs">
                  {d.billId ? (
                    <Link href={`/money/accounts/bills/${d.billId}`} className="text-[var(--accent)]">
                      {d.billNo}
                    </Link>
                  ) : (
                    "청구 전"
                  )}
                </td>
                {/* 단톡방 올리기(대표 2026-12-09): 안 준 날이 빨갛게 */}
                <td className="whitespace-nowrap text-xs tabular-nums">{d.sentOn ? <span className="text-[var(--ok)]">{d.sentOn.slice(5)}</span> : d.state === "open" ? "—" : <Badge tone="danger">안 줌</Badge>}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td colSpan={all ? 3 : 2} className="py-1.5 pr-2">
                합계
              </td>
              <td className={num}>{sum("count")}</td>
              <td className={num}>{won(sum("partsWon"))}</td>
              <td className={num}>{won(sum("laborWon"))}</td>
              <td className={num}>{won(sum("supplyWon"))}</td>
              <td className={num}>{won(sum("vatWon"))}</td>
              <td className={num}>{won(sum("totalWon"))}</td>
              <td />
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function BillsTable({ r, all, draftHref }: { r: R; all: boolean; /** 임시 청구서를 누르면 갈 곳: 임시 청구서 화면(대표 2026-12-09 "청구서 클릭한 것과 같이") */ draftHref: (customerId: string, from: string) => string }) {
  if (!r.bills.length && !r.drafts.length) return <Empty>조건에 맞는 청구서가 없습니다.</Empty>;
  return (
    <Card title={`청구서별 ${r.bills.length}장${r.drafts.length ? ` · 발행 전 ${r.drafts.length}장` : ""}`} help={{ kind: "panel", id: "ledger.bills" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>발행일</th>
              {all && <th className={th}>업체</th>}
              <th className={th}>번호</th>
              <th className={th}>청구 기간</th>
              <th className={`${th} text-right`}>대수</th>
              <th className={`${th} text-right`}>부품비</th>
              <th className={`${th} text-right`}>공임</th>
              <th className={`${th} text-right`}>공급가액</th>
              <th className={`${th} text-right`}>부가세</th>
              <th className={`${th} text-right`}>청구금액</th>
              <th className={`${th} text-right`}>받음</th>
              <th className={`${th} text-right`}>남음</th>
              <th className={th}>받을 날</th>
              <th className={th}>세금계산서</th>
            </tr>
          </thead>
          <tbody className="zebra divide-y divide-[var(--line)]">
            {/* 발행 전 임시 청구서: 맨 위, 보기만(발행·제외는 아래 청구할 것에서, 대표 2026-12-09) */}
            {r.drafts.map((d) => (
              <tr key={`${d.customerId}|${d.from}`} className="bg-[var(--surface-2)]/50">
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums text-[var(--muted)]" title="발행할 날: 청구 기간이 끝난 다음 첫 영업일(설정 › 영업일·휴무일). 이날 임시가 발행 대기가 되고 알림이 갑니다">
                  {d.issueOn}
                  {d.state === "open" && <span className="text-xs"> 예정</span>}
                </td>
                {all && <td className="pr-2">{d.customerName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={draftHref(d.customerId, d.from)} title="임시 청구서 보기·인쇄">
                    <Badge tone={d.state === "ready" ? "warn" : "accent"}>
                      {DRAFT_STATE_LABEL[d.state]}
                      {d.state === "ready" && d.waitDays ? ` ${d.waitDays}일` : ""}
                    </Badge>
                  </Link>
                </td>
                <td className="whitespace-nowrap pr-2 text-xs tabular-nums">
                  {d.from} ~ {d.to.slice(5)}
                </td>
                <td className={num}>{d.count}</td>
                <td className={num}>{won(d.partsWon)}</td>
                <td className={num}>{won(d.laborWon)}</td>
                <td className={num}>{won(d.supplyWon)}</td>
                <td className={num}>{won(d.vatWon)}</td>
                <td className={`${num} font-medium`}>{won(d.totalWon)}</td>
                <td className={num}>{won(0)}</td>
                <td className={num}>{won(d.totalWon)}</td>
                <td className="whitespace-nowrap pr-2 text-xs text-[var(--muted)]">{d.dueOn} 예정</td>
                <td className="whitespace-nowrap text-xs text-[var(--muted)]"></td>
              </tr>
            ))}
            {r.bills.map((b) => (
              <tr key={b.id} className={b.cancelledAt ? "text-[var(--muted)] line-through" : ""}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{b.issuedOn}</td>
                {all && <td className="pr-2">{b.customerName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={`/money/accounts/bills/${b.id}`} className="text-[var(--accent)]">
                    {b.docNo}
                  </Link>
                  {b.cancelledAt && <Badge>취소</Badge>}
                </td>
                <td className="whitespace-nowrap pr-2 text-xs">{b.periodFrom && b.periodTo ? `${b.periodFrom} ~ ${b.periodTo.slice(5)}` : `${b.ym} 출고분`}</td>
                <td className={num}>{b.count}</td>
                <td className={num}>{b.cancelledAt ? "" : won(b.partsWon)}</td>
                <td className={num}>{b.cancelledAt ? "" : won(b.laborWon)}</td>
                <td className={num}>{won(b.supplyWon)}</td>
                <td className={num}>{won(b.vatWon)}</td>
                <td className={`${num} font-medium`}>{won(b.totalWon)}</td>
                <td className={num}>{won(b.paid)}</td>
                <td className={`${num} ${b.remain > 0 && b.dueOn < r.today ? "font-bold text-[var(--danger)]" : ""}`}>{won(b.remain)}</td>
                <td className="whitespace-nowrap pr-2 text-xs">{b.dueOn}</td>
                <td className="whitespace-nowrap text-xs">{b.taxInvoiceNo ? "발행" : b.cancelledAt ? "" : "아직"}</td>
              </tr>
            ))}
            {/* 합계(대표 2026-12-10 '진행'): 발행 전은 확정 금액이 아니라 따로, 기간 합계는 발행한 것만·취소 뺌 */}
            {r.drafts.length > 0 && <SumRow label={`발행 전 합계 ${r.drafts.length}장`} all={all} xs={r.drafts.map((d) => ({ count: d.count, partsWon: d.partsWon, laborWon: d.laborWon, supplyWon: d.supplyWon, vatWon: d.vatWon, totalWon: d.totalWon, paid: 0, remain: d.totalWon }))} muted />}
            <SumRow label={`기간 합계 ${r.bills.filter((b) => !b.cancelledAt).length}장`} all={all} xs={r.bills.filter((b) => !b.cancelledAt)} />
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SumRow({ label, all, xs, muted }: { label: string; all: boolean; xs: { count: number; partsWon: number; laborWon: number; supplyWon: number; vatWon: number; totalWon: number; paid: number; remain: number }[]; muted?: boolean }) {
  const t = (k: "count" | "partsWon" | "laborWon" | "supplyWon" | "vatWon" | "totalWon" | "paid" | "remain") => xs.reduce((s, x) => s + x[k], 0);
  return (
    <tr className={`font-semibold ${muted ? "text-[var(--muted)]" : ""}`}>
      <td colSpan={all ? 4 : 3} className="py-1.5 pr-2">
        {label}
      </td>
      <td className={num}>{t("count")}</td>
      <td className={num}>{won(t("partsWon"))}</td>
      <td className={num}>{won(t("laborWon"))}</td>
      <td className={num}>{won(t("supplyWon"))}</td>
      <td className={num}>{won(t("vatWon"))}</td>
      <td className={num}>{won(t("totalWon"))}</td>
      <td className={num}>{won(t("paid"))}</td>
      <td className={num}>{won(t("remain"))}</td>
      <td colSpan={2} />
    </tr>
  );
}
