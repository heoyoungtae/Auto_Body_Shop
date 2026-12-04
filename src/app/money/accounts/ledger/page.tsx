// 매출처 원장(대표 2026-12-04 "거래처 원장은 검색조건 조회를 통해 목록을 형성하고 출력할 수 있다").
// 제목 오른쪽 거래처 고르기(대표 2026-12-04), 그 아래 한 줄 조건(기간·보기·상태·찾기) → 조회. 인쇄하면 조건과 표만 나온다(A4 세로). 엑셀도 같은 칸.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { arLedger, KIND_LABEL, LEDGER_STATES, LEDGER_VIEWS, normLedgerQuery, type LedgerQuery } from "@/modules/money/ar-ledger";
import { ledgerCustomers } from "@/modules/money/ledger-basis-store";
import { seoulDate } from "@/modules/platform/time";
import { DateField, MiniSelect, TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, buttonClass, Card, Empty, PageTitle } from "../../../_ui";
import { PrintButton } from "../../../reports/print-button";
import { AutoSubmit } from "./auto-submit";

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
  const db = await getDb();
  const r = await arLedger(db, q);
  const ym = today.slice(0, 7);
  const quick = [
    { label: "이번 달", from: `${ym}-01`, to: today },
    { label: "지난달", from: `${prevYm(ym)}-01`, to: lastDay(prevYm(ym)) },
    { label: "올해", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
  const cname = q.customerId ? r.customers[0]?.name : "업체 전체";
  const keep = (skip: keyof LedgerQuery) =>
    Object.entries({ from: q.from, to: q.to, view: q.view, state: q.state, q: q.q, c: q.customerId ?? "" })
      .filter(([k, v]) => v && k !== (skip === "customerId" ? "c" : skip))
      .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  return (
    <>
      <div className="no-print print:hidden">
        <PageTitle
          help="credit.ledger"
          crumbs={[{ label: "업체 외상", href: "/money/accounts" }]}
          sub="조건을 고르고 조회하면 목록이 만들어집니다. 인쇄·엑셀은 지금 보이는 목록 그대로 나옵니다."
          actions={
            <>
              <a href={`/api/ar-ledger?${qs(q)}`} className={buttonClass("secondary")}>
                엑셀로 받기
              </a>
              <PrintButton />
            </>
          }
        >
          <span className="inline-flex flex-wrap items-center gap-3">
            매출처 원장
            <form method="get" className="inline-flex text-base font-normal">
              {keep("customerId")}
              <AutoSubmit>
                <MiniSelect help="ledger.customer" name="c" defaultValue={q.customerId ?? ""} placeholder="업체 전체" options={(await ledgerCustomers(db)).map((c) => ({ value: c.id, label: c.name }))} />
              </AutoSubmit>
            </form>
          </span>
        </PageTitle>
        <form method="get" className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2.5">
          {q.customerId && <input type="hidden" name="c" value={q.customerId} />}
          <DateField help="ledger.from" name="from" defaultValue={q.from} quick={[]} plain />
          <DateField help="ledger.to" name="to" defaultValue={q.to} quick={[]} plain />
          <span className="flex !flex-none items-center gap-1 text-sm">
            {quick.map((x) => (
              <Link key={x.label} href={`/money/accounts/ledger?${qs(q, { from: x.from, to: x.to })}`} className={buttonClass(q.from === x.from && q.to === x.to ? "primary" : "secondary")}>
                {x.label}
              </Link>
            ))}
          </span>
          <span className="flex !flex-none items-center">
            <MiniSelect help="ledger.view" name="view" defaultValue={q.view} options={opts(LEDGER_VIEWS)} />
          </span>
          {q.view !== "ledger" && (
            <span className="flex !flex-none items-center">
              <MiniSelect help="ledger.state" name="state" defaultValue={q.state} options={opts(LEDGER_STATES)} />
            </span>
          )}
          <div className="w-72 !flex-none">
            <TextField help="ledger.q" name="q" defaultValue={q.q} />
          </div>
          <span className="flex !flex-none items-center">
            <SubmitButton>조회</SubmitButton>
          </span>
        </form>
      </div>
      {/* 인쇄 머리 */}
      <div className="mb-2 hidden print:block">
        <h1 className="text-xl font-bold">매출처 원장 · {cname}</h1>
        <p className="text-xs">
          {q.from} ~ {q.to} · {LEDGER_VIEWS[q.view]}
          {q.view !== "ledger" && q.state !== "all" ? ` · ${LEDGER_STATES[q.state]}` : ""}
          {q.q ? ` · 찾기 '${q.q}'` : ""} · 뽑은 날 {today}
        </p>
      </div>
      <style>{"@media print { @page { size: A4 portrait; margin: 12mm; } }"}</style>
      {q.view === "ledger" && <LedgerTables r={r} all={!q.customerId} />}
      {q.view === "cars" && <CarsTable r={r} all={!q.customerId} />}
      {q.view === "bills" && <BillsTable r={r} all={!q.customerId} />}
    </>
  );

}

type R = Awaited<ReturnType<typeof arLedger>>;

function LedgerTables({ r, all }: { r: R; all: boolean }) {
  if (!r.blocks.length) return <Empty>이 기간에 거래가 없습니다.</Empty>;
  return (
    <div className="space-y-4">
      {r.blocks.map((b) => (
        <Card key={b.customerId} title={all ? b.name : "원장"} help={{ kind: "panel", id: "ledger.block" }} actions={<span className="text-xs text-[var(--muted)]">{b.bizNo ?? ""}</span>}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className={th}>날짜</th>
                  <th className={th}>구분</th>
                  <th className={th}>번호</th>
                  <th className={th}>적요</th>
                  <th className={`${th} text-right`}>매출</th>
                  <th className={`${th} text-right`}>입금</th>
                  <th className={`${th} text-right`}>잔액</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {b.entries.map((e, i) => (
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
                    <td className={num}>{e.sale ? won(e.sale) : ""}</td>
                    <td className={num}>{e.pay ? won(e.pay) : ""}</td>
                    <td className={`${num} font-medium`}>{e.kind === "bill" ? "" : won(e.balance)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td colSpan={4} className="py-1.5 pr-2">
                    기간 합계
                  </td>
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
          전체 · 이월 {won(r.total.carry)} · 매출 {won(r.total.sale)} · 입금 {won(r.total.pay)} · 잔액 {won(r.total.balance)}원
        </p>
      )}
    </div>
  );
}

function CarsTable({ r, all }: { r: R; all: boolean }) {
  if (!r.cars.length) return <Empty>조건에 맞는 차가 없습니다.</Empty>;
  const sum = (k: "totalWon" | "paid" | "remain") => r.cars.reduce((s, l) => s + l[k], 0);
  return (
    <Card title={`차량별 ${r.cars.length}대`} help={{ kind: "panel", id: "ledger.cars" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>출고일</th>
              {all && <th className={th}>업체</th>}
              <th className={th}>차량번호</th>
              <th className={th}>거래명세서</th>
              <th className={`${th} text-right`}>금액</th>
              <th className={`${th} text-right`}>받음</th>
              <th className={`${th} text-right`}>남음</th>
              <th className={th}>받을 날</th>
              <th className={th}>청구서</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {r.cars.map((l) => (
              <tr key={l.statementId}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{l.deliveredOn}</td>
                {all && <td className="pr-2">{l.customerName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={`/money/ro/${l.roId}`} className="text-[var(--accent)]">
                    {l.plateNo}
                  </Link>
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
                <td className={num}>{won(l.totalWon)}</td>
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
              <td colSpan={all ? 4 : 3} className="py-1.5 pr-2">
                합계
              </td>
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

function BillsTable({ r, all }: { r: R; all: boolean }) {
  if (!r.bills.length) return <Empty>조건에 맞는 청구서가 없습니다.</Empty>;
  return (
    <Card title={`청구서별 ${r.bills.length}장`} help={{ kind: "panel", id: "ledger.bills" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>발행일</th>
              {all && <th className={th}>업체</th>}
              <th className={th}>번호</th>
              <th className={th}>청구 기간</th>
              <th className={`${th} text-right`}>대수</th>
              <th className={`${th} text-right`}>금액</th>
              <th className={`${th} text-right`}>받음</th>
              <th className={`${th} text-right`}>남음</th>
              <th className={th}>받을 날</th>
              <th className={th}>세금계산서</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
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
                <td className={num}>{won(b.totalWon)}</td>
                <td className={num}>{won(b.paid)}</td>
                <td className={`${num} ${b.remain > 0 && b.dueOn < r.today ? "font-bold text-[var(--danger)]" : ""}`}>{won(b.remain)}</td>
                <td className="whitespace-nowrap pr-2 text-xs">{b.dueOn}</td>
                <td className="whitespace-nowrap text-xs">{b.taxInvoiceNo ? "적음" : b.cancelledAt ? "" : "없음"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
