import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { arBill, customer, tradeDoc } from "@/db/schema";
import { CONFIRM_KIND_LABEL, confirmView } from "@/modules/money/ar-confirm";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { customerLedgerRule, periodText, tradeDocNoText } from "@/modules/money/ledger-rules";
import { dotDate, tradeStatement } from "@/modules/money/trade-statement";
import { loadShopInfo } from "@/modules/platform/shop";
import { TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { ErrorBox, Notice, PageTitle } from "../../_ui";
import { PdfButton } from "../../reports/print-button";
import { AppTradeSheet } from "../../money/accounts/app-trade-sheet";
import { TradeSheet } from "../../money/accounts/trade-sheet";
import { answerConfirmAction } from "./actions";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/**
 * 업체용: 문자·알림톡·카카오톡으로 받은 링크에서 거래명세서·청구서를 보고 '확인' 또는 '이의 있음'(대표 2026-12-05).
 * 로그인 없이 열린다. 보이는 것은 그 문서 한 장(인쇄 양식 그대로)과 답하는 칸뿐. 답하면 링크는 폐기된다.
 */
export default async function ConfirmPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string; done?: string }> }) {
  const [{ token }, q] = await Promise.all([params, searchParams]);
  const db = await getDb();
  const shop = await loadShopInfo(db);
  const view = await confirmView(db, token);
  const head = (sub?: string) => (
    <PageTitle help="public.confirm" sub={sub ?? shop.name}>
      {shop.name || "공업사"} 확인 요청
    </PageTitle>
  );
  if (q.done || view.state === "answered") {
    const ok = (q.done ?? view.answer) !== "dispute";
    return (
      <div className="mx-auto max-w-xl">
        {head()}
        <Notice>{ok ? "확인해 주셔서 감사합니다." : "이의 내용을 받았습니다. 확인 뒤 연락드리겠습니다."} 이 링크는 이제 쓸 수 없습니다(폐기). 창을 닫으셔도 됩니다.</Notice>
      </div>
    );
  }
  if (view.state !== "open")
    return (
      <div className="mx-auto max-w-xl">
        {head()}
        <Notice>{view.state === "expired" ? "링크 기한이 지났습니다. 보낸 곳에 다시 요청해 주세요." : view.state === "replaced" ? "그 뒤에 문서가 고쳐졌습니다. 새로 받은 링크로 확인해 주세요." : "올바르지 않은 링크입니다."}</Notice>
      </div>
    );
  const basis = await loadLedgerBasis(db);
  const [c] = await db.select().from(customer).where(eq(customer.id, view.customerId));
  const techbay = customerLedgerRule(c, basis).form === "techbay";
  let no = "";
  let sheet;
  let line = "";
  if (view.kind === "trade") {
    const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, view.docId));
    no = tradeDocNoText(d);
    const tv = await tradeStatement(db, view.customerId, { tradeDocId: view.docId });
    line = `출고일 ${d.tradeOn} · ${tv.rows.length}대 · 합계 ${won(tv.total)}`;
    sheet = techbay ? <TradeSheet view={tv} docNo={no} /> : <AppTradeSheet view={tv} shop={shop} buyer={{ name: c.name, bizNo: c.bizNo, contactName: c.contactName }} docNo={no} date={d.tradeOn.replaceAll("-", ".")} />;
  } else {
    const [b] = await db.select().from(arBill).where(eq(arBill.id, view.docId));
    no = b.docNo;
    const tv = await tradeStatement(db, view.customerId, { billId: view.docId });
    const pf = b.periodFrom ?? `${b.ym}-01`;
    const pt = b.periodTo ?? pf;
    line = `청구 기간 ${periodText(pf, pt)} · ${tv.rows.length}대 · 합계 ${won(b.totalWon)} · 받을 날 ${b.dueOn}`;
    sheet = techbay ? (
      <TradeSheet view={tv} title="청구서" docNo={no} period={pf === pt ? dotDate(pf) : `${dotDate(pf)} ~ ${dotDate(pt)}`} daySub={basis.daySub} />
    ) : (
      <AppTradeSheet view={tv} title="청구서" shop={shop} buyer={{ name: c.name, bizNo: c.bizNo, contactName: c.contactName }} docNo={no} date={b.issuedOn.replaceAll("-", ".")} />
    );
  }
  const label = `${CONFIRM_KIND_LABEL[view.kind]} ${no}`;
  return (
    <div>
      <div className="mx-auto max-w-3xl print:hidden">
        {head(`${view.customerName} 님께 보내는 ${label} · ${line}`)}
        <ErrorBox message={q.error} />
        <p className="mb-2 text-sm">아래 내용을 보시고 맨 아래에서 &lsquo;확인&rsquo; 또는 &lsquo;이의 있음&rsquo;을 눌러 주세요.</p>
        <div className="mb-2 flex justify-end">
          <PdfButton fileName={`${label}_${shop.name}`} />
        </div>
      </div>
      {sheet}
      <form action={answerConfirmAction} className="mx-auto mt-6 max-w-xl space-y-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 print:hidden">
        <input type="hidden" name="token" value={token} />
        <TextField help="confirm.name" name="name" required />
        <div className="flex flex-wrap gap-2">
          <SubmitButton name="answer" value="ok">
            확인
          </SubmitButton>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-[var(--muted)]">이의 있음(금액이 다르거나 빠진·잘못 들어간 차가 있을 때)</summary>
          <div className="mt-2 space-y-2">
            <TextField help="confirm.note" name="note" />
            <SubmitButton name="answer" value="dispute" variant="secondary">
              이의 보내기
            </SubmitButton>
          </div>
        </details>
      </form>
    </div>
  );
}
