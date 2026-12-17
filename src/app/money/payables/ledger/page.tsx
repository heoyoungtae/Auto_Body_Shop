// 매입처 원장(대표 2026-12-04: 매출처·매입처 원장은 따로, 조회·인쇄 틀은 같게. 메뉴 회계 › 거래처 원장).
// 제목 오른쪽 매입처 고르기, 그 아래 한 줄 조건(기간·보기·상태·찾기) → 조회. 인쇄하면 조건과 표만(A4 세로). 엑셀도 같은 칸.
// 한 업체를 고르면 이 화면이 그 업체 화면이다(대표 2026-12-04 "두 화면을 하나로"): 머리에 결제 조건·잔액, 조회 줄 아래 '지급 결의할 것'.
import Link from "@/app/_link";
import { LedgerPhoneList } from "../../_ledger-phone";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { supplierLedger } from "@/modules/money/payable";
import { freshenSupplierNts, ntsWarning } from "@/modules/purchase/supplier-nts";
import { NtsWarn } from "../../../suppliers/nts-warn";
import { apBillBoard } from "@/modules/money/ap-bill";
import { ApBillCard } from "./ap-bill-card";
import { SettleCard } from "./settle-card";
import { AP_ENTRY_LABEL, counterpartOf, AP_KIND, AP_STATES, AP_VIEWS, apLedger, apSuppliers, normApQuery, type ApQuery } from "@/modules/money/ap-ledger";
import { EXP_STATUS, payTermLabel } from "@/modules/money/rules";
import { seoulDate } from "@/modules/platform/time";
import { DateRangeField, MiniSelect, TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { LiveForm } from "../../../_live-form";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../../_ui";
import { PrintButton } from "../../../reports/print-button";
import { AutoSubmit } from "../../accounts/ledger/auto-submit";

const won = (n: number) => n.toLocaleString("ko-KR");
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
function qs(q: ApQuery, over: Partial<ApQuery> = {}) {
  const m = { ...q, ...over };
  const p = new URLSearchParams();
  if (m.supplierId) p.set("s", m.supplierId);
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

export default async function ApLedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams;
  const user = await requireUser();
  if (!can(user, "expense.draft") && !can(user, "expense.pay")) return <p className="text-sm text-[var(--muted)]">매입처 원장은 공장장·회계 담당·대표가 봅니다.</p>;
  const today = seoulDate();
  const q = normApQuery(p, today);
  const db = await getDb();
  const r = await apLedger(db, q);
  const ym = today.slice(0, 7);
  const quick = [
    { label: "이번 달", from: `${ym}-01`, to: today },
    { label: "지난달", from: `${prevYm(ym)}-01`, to: lastDay(prevYm(ym)) },
    { label: "올해", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
  const sname = q.supplierId ? r.suppliers[0]?.name : "매입처 전체";
  // 한 업체: 결제 조건·잔액, 국세청 휴·폐업 경고, 양쪽 거래 업체, 지급 결의할 것
  const one = q.supplierId ? await supplierLedger(db, q.supplierId) : null;
  const nts = one ? (one.open.length ? await freshenSupplierNts(db, one.s.id) : one.s.nts) : null;
  const other = one ? await counterpartOf(db, "supplier", one.s.bizNo) : null;
  const board = one ? await apBillBoard(db, one.s.id) : null;
  const keep = Object.entries({ from: q.from, to: q.to, view: q.view, state: q.state, q: q.q })
    .filter(([, v]) => v)
    .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  return (
    <>
      <div className="no-print print:hidden">
        <PageTitle
          help="ap.ledger"
          crumb={one ? one.s.name : "매입처 전체"}
          sub={one ? `${one.s.bizNo ?? "사업자번호 없음"} · 결제 조건 ${payTermLabel(one.s.payTerm, one.s.payDay)} · 잔액 ${won(one.balance)}원${one.prepaid.length ? ` · 선급금 잔액(미입고) ${won(one.prepaid.reduce((a, x) => a + x.balance, 0))}원` : ""}` : undefined}
          actions={
            <>
              {one && (
                <Link href={`/suppliers/${one.s.id}#bank`} className={buttonClass("secondary")}>
                  업체 정보·계좌
                </Link>
              )}
              <a href={`/api/ap-ledger?${qs(q)}`} className={buttonClass("secondary")}>
                엑셀로 받기
              </a>
              <PrintButton />
            </>
          }
        >
          <span className="inline-flex flex-wrap items-center gap-3">
            매입처 원장 조회
            <form method="get" className="inline-flex text-base font-normal">
              {keep}
              <AutoSubmit>
                <MiniSelect help="ap.supplier" name="s" defaultValue={q.supplierId ?? ""} placeholder="매입처 전체" options={(await apSuppliers(db)).map((s) => ({ value: s.id, label: s.name }))} />
              </AutoSubmit>
            </form>
          </span>
        </PageTitle>
        <LiveForm className="ledger-bar mb-3 flex flex-wrap items-end gap-2 rounded-lg [&_.fld-label]:whitespace-nowrap !gap-2 border border-[var(--line)] bg-[var(--surface)] p-2.5">
          {q.supplierId && <input type="hidden" name="s" value={q.supplierId} />}
          <DateRangeField help="ledger.range" fromName="from" toName="to" from={q.from} to={q.to} />
          <span className="flex !flex-none items-center gap-0.5 text-sm">
            {quick.map((x) => (
              <Link key={x.label} href={`/money/payables/ledger?${qs(q, { from: x.from, to: x.to })}`} className={`${buttonClass(q.from === x.from && q.to === x.to ? "primary" : "secondary")} !h-9 !px-2 !text-xs`}>
                {x.label}
              </Link>
            ))}
          </span>
          <span className="ledger-view flex !flex-none items-center">
            <MiniSelect help="ap.view" name="view" defaultValue={q.view} options={opts(AP_VIEWS)} />
          </span>
          {q.view !== "ledger" && (
            <span className="flex !flex-none items-center">
              <MiniSelect help="ap.state" name="state" defaultValue={q.state} options={opts(AP_STATES)} />
            </span>
          )}
          {/* 조회 단추 없이 바꾸면 바로(대표 2026-12-09) */}
          <span className="ledger-q !min-w-72 !flex-1 !flex-nowrap items-center">
            <TextField help="ap.q" name="q" defaultValue={q.q} clearable />
          </span>
        </LiveForm>
        <ErrorBox message={p.error} />
        {p.notice && <Notice>{p.notice}</Notice>}
        {one && other && (
          <p className="mb-3 text-sm">
            이 업체는 우리 매출처(업체 고객)이기도 합니다:{" "}
            <Link href={other.href} className="text-[var(--accent)]">
              {other.name} {other.label}
            </Link>{" "}
            <span className="text-xs text-[var(--muted)]">(상계하지 않고 따로 봅니다)</span>
          </p>
        )}
        {one && (
          <div className="mb-4">
            <NtsWarn text={ntsWarning(one.s.name, nts)} supplierId={one.s.id} />
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {board && <ApBillCard b={board} supplierId={one.s.id} draft={can(user, "expense.draft")} today={today} />}
              <SettleCard r={one} draft={can(user, "expense.draft")} today={today} waitIds={board?.groups.flatMap((g) => g.items.map((x) => x.id)) ?? []} />
            </div>
          </div>
        )}
      </div>
      {/* 인쇄 머리 */}
      <div className="mb-2 hidden print:block">
        <h1 className="text-xl font-bold">매입처 원장 · {sname}</h1>
        <p className="text-xs">
          {q.from} ~ {q.to} · {AP_VIEWS[q.view]}
          {q.view !== "ledger" && q.state !== "all" ? ` · ${AP_STATES[q.state]}` : ""}
          {q.q ? ` · 찾기 '${q.q}'` : ""} · 뽑은 날 {today}
        </p>
      </div>
      <style>{"@media print { @page { size: A4 portrait; margin: 12mm; } }"}</style>
      {q.view === "ledger" && <LedgerTables r={r} all={!q.supplierId} />}
      {q.view === "items" && <ItemsTable r={r} all={!q.supplierId} />}
      {q.view === "pays" && <PaysTable r={r} all={!q.supplierId} />}
    </>
  );
}

type R = Awaited<ReturnType<typeof apLedger>>;

function LedgerTables({ r, all }: { r: R; all: boolean }) {
  if (!r.blocks.length) return <Empty>이 기간에 거래가 없습니다.</Empty>;
  return (
    <div className="space-y-4">
      {r.blocks.map((b) => (
        <Card key={b.supplierId} title={all ? b.name : "원장"} help={{ kind: "panel", id: "ap.block" }} actions={<span className="text-xs text-[var(--muted)]">{b.bizNo ?? ""}</span>}>
          {/* 휴대폰은 두 줄 카드, 640px 이상·인쇄는 표(매출처 원장과 같은 틀) */}
          <LedgerPhoneList
            rows={b.entries.map((e) => ({ on: e.on, kind: AP_ENTRY_LABEL[e.kind], no: e.no, href: e.href, memo: e.memo, amount: e.buy - e.pay, balance: e.balance }))}
            amountHead="매입"
            total={{ label: "기간 합계", amount: b.buy, minus: ["지급", b.pay], balance: b.balance }}
          />
          <div className="overflow-x-auto max-sm:hidden print:block">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className={th}>날짜</th>
                  <th className={th}>구분</th>
                  <th className={th}>번호</th>
                  <th className={th}>적요</th>
                  <th className={`${th} text-right`}>매입</th>
                  <th className={`${th} text-right`}>지급</th>
                  <th className={`${th} text-right`}>잔액</th>
                </tr>
              </thead>
              <tbody className="zebra divide-y divide-[var(--line)]">
                {b.entries.map((e, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{e.on}</td>
                    <td className="whitespace-nowrap pr-2">{AP_ENTRY_LABEL[e.kind]}</td>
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
                    <td className={num}>{e.buy ? won(e.buy) : ""}</td>
                    <td className={num}>{e.pay ? won(e.pay) : ""}</td>
                    <td className={`${num} font-medium`}>{won(e.balance)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td colSpan={4} className="py-1.5 pr-2">
                    기간 합계
                  </td>
                  <td className={num}>{won(b.buy)}</td>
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
          전체 · 이월 {won(r.total.carry)} · 매입 {won(r.total.buy)} · 지급 {won(r.total.pay)} · 잔액 {won(r.total.balance)}원
        </p>
      )}
    </div>
  );
}

function ItemsTable({ r, all }: { r: R; all: boolean }) {
  if (!r.items.length) return <Empty>조건에 맞는 매입 건이 없습니다.</Empty>;
  return (
    <Card title={`건별 ${r.items.length}건`} help={{ kind: "panel", id: "ap.items" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>생긴 날</th>
              {all && <th className={th}>매입처</th>}
              <th className={th}>원 전표</th>
              <th className={th}>계정</th>
              <th className={th}>계산서</th>
              <th className={`${th} text-right`}>공급가</th>
              <th className={`${th} text-right`}>부가세</th>
              <th className={`${th} text-right`}>금액</th>
              <th className={th}>지급 기한</th>
              <th className={th}>지급 결의</th>
            </tr>
          </thead>
          <tbody className="zebra divide-y divide-[var(--line)]">
            {r.items.map((x) => (
              <tr key={x.id}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{x.accruedOn}</td>
                {all && <td className="pr-2">{x.supplierName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={x.href} className="text-[var(--accent)]">
                    {x.label}
                  </Link>
                </td>
                <td className="whitespace-nowrap pr-2 text-xs">{AP_KIND[x.kind] ?? x.kind}</td>
                <td className="whitespace-nowrap pr-2 text-xs">{x.invoiceNo ?? <span className="text-[var(--warn)]">없음</span>}</td>
                <td className={num}>{won(x.supplyWon)}</td>
                <td className={num}>{won(x.vatWon)}</td>
                <td className={num}>{won(x.amountWon)}</td>
                <td className={`whitespace-nowrap pr-2 text-xs ${x.status !== "paid" && x.dueOn < r.today ? "font-bold text-[var(--danger)]" : ""}`}>{x.dueOn}</td>
                <td className="whitespace-nowrap text-xs">
                  {x.settleNo ? (
                    <>
                      {x.settleNo} <Badge tone={x.status === "paid" ? "ok" : "accent"}>{EXP_STATUS[x.status as keyof typeof EXP_STATUS] ?? x.status}</Badge>
                    </>
                  ) : (
                    x.apBillId ? "청구서 대조함" : "결의 전"
                  )}
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td colSpan={all ? 5 : 4} className="py-1.5 pr-2">
                합계
              </td>
              <td className={num}>{won(r.items.reduce((a, x) => a + x.supplyWon, 0))}</td>
              <td className={num}>{won(r.items.reduce((a, x) => a + x.vatWon, 0))}</td>
              <td className={num}>{won(r.items.reduce((a, x) => a + x.amountWon, 0))}</td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function PaysTable({ r, all }: { r: R; all: boolean }) {
  if (!r.pays.length) return <Empty>조건에 맞는 지급 결의가 없습니다.</Empty>;
  return (
    <Card title={`지급별 ${r.pays.length}장`} help={{ kind: "panel", id: "ap.pays" }}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className={th}>날짜</th>
              {all && <th className={th}>매입처</th>}
              <th className={th}>지급 결의</th>
              <th className={`${th} text-right`}>건수</th>
              <th className={`${th} text-right`}>금액</th>
              <th className={th}>상태</th>
              <th className={th}>보낸 곳</th>
            </tr>
          </thead>
          <tbody className="zebra divide-y divide-[var(--line)]">
            {r.pays.map((x) => (
              <tr key={x.id}>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{x.on}</td>
                {all && <td className="pr-2">{x.supplierName}</td>}
                <td className="whitespace-nowrap pr-2">
                  <Link href={`/money/expenses/${x.id}`} className="text-[var(--accent)]">
                    {x.docNo}
                  </Link>
                </td>
                <td className={num}>{x.count}</td>
                <td className={num}>{won(x.amountWon)}</td>
                <td className="whitespace-nowrap pr-2 text-xs">{x.paid ? <Badge tone="ok">지급함</Badge> : <Badge tone="accent">결재·지급 전</Badge>}</td>
                <td className="text-xs">{x.paidTo ?? ""}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td colSpan={all ? 4 : 3} className="py-1.5 pr-2">
                합계
              </td>
              <td className={num}>{won(r.pays.reduce((a, x) => a + x.amountWon, 0))}</td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
