import { Plate } from "@/app/_plate";
// 발행 전 임시 청구서 화면(대표 2026-12-09 "임시 클릭하면 청구서 클릭한 것과 같이 임시 청구서 화면으로").
// 발행한 청구서(bills/[id])와 같은 종이 양식으로 보고 인쇄한다. 번호(BL)·발행일은 발행할 때 정해지므로 '임시'·발행할 날(예정)로 적는다.
// 발행 대기면 여기서 바로 발행(회계·대표). 차를 빼거나 업체 확인은 원장의 '청구할 것'에서.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { billDrafts } from "@/modules/money/bill-draft";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { periodText } from "@/modules/money/ledger-rules";
import { dotDate, tradeStatement } from "@/modules/money/trade-statement";
import { payTermLabel } from "@/modules/money/rules";
import { loadShopInfo, shopAddressLine } from "@/modules/platform/shop";
import { requireUser } from "../../../../_lib/session";
import { SubmitButton } from "../../../../_submit";
import { Badge, buttonClass, Empty, ErrorBox, PageTitle } from "../../../../_ui";
import { PrintButton } from "../../../../reports/print-button";
import { issueDraftAction } from "../../actions";
import { TradeSheet } from "../../trade-sheet";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export default async function DraftBillPage({ searchParams }: { searchParams: Promise<{ c?: string; from?: string; sub?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래처 청구서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const cid = q.c && /^[0-9a-f-]{36}$/.test(q.c) ? q.c : null;
  if (!cid || !ISO.test(q.from ?? "")) return <Empty>임시 청구서를 찾지 못했습니다. 매출처 원장에서 다시 열어 주세요.</Empty>;
  const db = await getDb();
  const { customer: c, rule, drafts, periodLabel } = await billDrafts(db, cid);
  const back = `/money/accounts/ledger?c=${cid}&view=bills`;
  const d = drafts.find((x) => x.from === q.from);
  if (!d)
    return (
      <>
        <PageTitle help="credit.draftBill">임시 청구서</PageTitle>
        <Empty>
          이 기간의 임시 청구서가 없습니다(이미 발행했거나 차를 모두 뺐습니다).{" "}
          <Link href={back} className="text-[var(--accent)]">
            매출처 원장으로
          </Link>
        </Empty>
      </>
    );
  const techbay = rule.form === "techbay";
  const daySub = q.sub === "1" ? true : q.sub === "0" ? false : (await loadLedgerBasis(db)).daySub;
  const tview = techbay ? await tradeStatement(db, cid, { statementIds: d.lines.map((l) => l.statementId) }) : null;
  const shop = techbay ? null : await loadShopInfo(db);
  const periodLine = d.from === d.to ? dotDate(d.from) : `${dotDate(d.from)} ~ ${dotDate(d.to)}`;
  const self = `/money/accounts/bills/draft?c=${cid}&from=${d.from}`;
  const lines = [...d.lines].sort((a, b) => a.deliveredOn.localeCompare(b.deliveredOn));
  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="credit.draftBill"
          crumbs={[{ label: c.name, href: `/money/accounts/ledger?c=${cid}` }]}
          crumb={`임시 청구서 (${periodText(d.from, d.to)})`}
          sub={
            <>
              <Link href={back} className="text-[var(--accent)]">
                {c.name} 매출처 원장
              </Link>{" "}
              · 청구 기간 {periodText(d.from, d.to)} ({periodLabel}) · 발행할 날 {d.issueOn} · 받을 날 예정 {d.dueOn}
            </>
          }
          actions={
            <div className="flex flex-wrap gap-3">
              {techbay && (
                <Link href={`${self}&sub=${daySub ? "0" : "1"}`} className={buttonClass("secondary")} title="설정 › 돈·구매 기준 › 거래처 청구에서 기본값을 정합니다">
                  {daySub ? "일자별 소계 빼기" : "일자별 소계 넣기"}
                </Link>
              )}
              <PrintButton />
              <Link href={`/money/accounts/ledger?c=${cid}#draft-${d.from}`} className={buttonClass("secondary")} title="차별 내역·제외·업체 확인">
                청구할 것
              </Link>
              {can(user, "money.close_month") && d.state === "ready" && (
                <form action={issueDraftAction}>
                  <input type="hidden" name="customerId" value={cid} />
                  <input type="hidden" name="from" value={d.from} />
                  <input type="hidden" name="to" value={d.to} />
                  <SubmitButton>발행</SubmitButton>
                </form>
              )}
            </div>
          }
        >
          임시 청구서
        </PageTitle>
        <ErrorBox message={q.error} />
        <div className="mb-3 flex flex-wrap gap-2 text-sm">
          {d.state === "ready" ? <Badge tone="warn">발행 대기{d.waitDays ? ` ${d.waitDays}일` : ""}</Badge> : <Badge tone="accent">임시 · {d.issueOn}에 발행 대기</Badge>}
          <Badge>
            {d.lines.length}대 · {won(d.totalWon)}
          </Badge>
          <span className="text-xs text-[var(--muted)]">발행하면 청구서 번호(BL)와 받을 날이 정해지고 묶인 거래명세서는 잠깁니다. 그 전까지는 출고가 더 들어오면 저절로 늘어납니다.</span>
        </div>
      </div>

      {tview ? (
        <TradeSheet view={tview} title="청구서" docNo="임시(발행 전)" period={periodLine} daySub={daySub} />
      ) : (
        <section className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-5 text-sm print:border-0 print:p-0">
          <h2 className="mb-4 text-center text-2xl font-bold tracking-widest">청 구 서 (임시)</h2>
          <div className="mb-4 grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-lg font-semibold">{c.name} 귀하</p>
              <p>사업자등록번호 {c.bizNo ?? "-"}</p>
              {c.contactName && <p>담당 {c.contactName}</p>}
              <p className="mt-2">청구 번호 임시(발행 전) · 발행할 날 {d.issueOn}</p>
              <p>
                청구 기간 {periodLine} · 결제 조건 {c.payTerm ? payTermLabel(c.payTerm, c.payDay) : "-"}
              </p>
              <p className="font-semibold">입금 기한 {d.dueOn}(예정)</p>
            </div>
            <div className="md:text-right">
              <p className="font-semibold">{shop?.name || "(사업장 정보 미입력)"}</p>
              <p>
                사업자등록번호 {shop?.bizNo || "-"} · 대표 {shop?.ceo || "-"}
              </p>
              <p>{shop ? shopAddressLine(shop) : ""}</p>
              <p>{shop?.phone}</p>
            </div>
          </div>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-y border-[var(--line-strong)] text-left">
                <th className="py-1.5 pr-2">출고일</th>
                <th className="pr-2">차량번호</th>
                <th className="pr-2">수리 번호</th>
                <th className="pr-2">정비명세서</th>
                <th className="pr-2 text-right">공급가</th>
                <th className="pr-2 text-right">부가세</th>
                <th className="text-right">합계</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {lines.map((l) => (
                <tr key={l.statementId}>
                  <td className="py-1.5 pr-2 tabular-nums">{l.deliveredOn}</td>
                  <td className="pr-2"><Plate v={l.plateNo} /></td>
                  <td className="pr-2">{l.roNo}</td>
                  <td className="pr-2">{l.statementNo}</td>
                  <td className="pr-2 text-right tabular-nums">{won(l.supplyWon)}</td>
                  <td className="pr-2 text-right tabular-nums">{won(l.vatWon)}</td>
                  <td className="text-right tabular-nums">{won(l.totalWon)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--line-strong)] font-semibold">
                <td colSpan={4} className="py-2">
                  합계 {lines.length}건
                </td>
                <td className="pr-2 text-right tabular-nums">{won(d.supplyWon)}</td>
                <td className="pr-2 text-right tabular-nums">{won(d.vatWon)}</td>
                <td className="text-right tabular-nums">{won(d.totalWon)}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}
    </>
  );
}
