// 일자별 거래명세서(TS) 한 장 보기·인쇄(대표 2026-12-04). 양식은 업체 설정대로: 테크베이 = 테크베이 요구 양식(A4 가로), 나머지 = 우리 앱 양식(A4 세로).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { TRADE_DOC_STATES, TRADE_FORMS } from "@/modules/money/ledger-rules";
import { docMeta, tradeDocHead } from "@/modules/money/trade-doc";
import { seoulDate } from "@/modules/platform/time";
import { tradeStatement } from "@/modules/money/trade-statement";
import { loadShopInfo } from "@/modules/platform/shop";
import { requireUser, userMessage } from "../../../../_lib/session";
import { SubmitButton } from "../../../../_submit";
import { Badge, buttonClass, Empty, ErrorBox, Notice, PageTitle } from "../../../../_ui";
import { tradeDocSentAction } from "../../actions";
import { PdfButton, PrintButton } from "../../../../reports/print-button";
import { AppTradeSheet } from "../../app-trade-sheet";
import { TradeSheet } from "../../trade-sheet";

export default async function TradeDocPage({ params, searchParams }: { params: Promise<{ docId: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const [{ docId }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래명세서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  let head, view;
  try {
    head = await tradeDocHead(db, docId);
    view = await tradeStatement(db, head.customer.id, { tradeDocId: docId });
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const cid = head.customer.id;
  const st = new URLSearchParams(view.rows.map((r) => ["st", r.statementId]));
  const locked = view.rows.some((r) => r.billNo);
  const billNo = view.rows.find((r) => r.billNo)?.billNo;
  const meta = docMeta(head.doc, locked, seoulDate());
  const no = meta.noText;
  return (
    <div>
      <div className="no-print mb-4 print:hidden">
        <PageTitle
          help="credit.tradeDoc"
          crumbs={[{ label: head.customer.name, href: `/money/accounts/${cid}` }]}
          sub={`${head.customer.name} · 출고일 ${head.doc.tradeOn} · ${view.rows.length}대 · 합계 ${view.total.toLocaleString("ko-KR")}원 · ${TRADE_FORMS[head.form]}`}
          actions={
            <>
              {!locked && view.rows.length > 0 && (
                <Link href={`/money/accounts/${cid}/trade?${st}`} className={buttonClass("secondary")}>
                  {meta.state === "confirmed" ? "고침본 만들기" : "작업내용 고치기"}
                </Link>
              )}
              {view.rows.length > 0 && (
                <form action={tradeDocSentAction}>
                  <input type="hidden" name="docId" value={docId} />
                  <SubmitButton variant="secondary">업체에 줌(오늘)</SubmitButton>
                </form>
              )}
              {head.form === "techbay" && view.rows.length > 0 && (
                <a href={`/api/trade-statement/${cid}?${st}`} className={buttonClass("secondary")}>
                  엑셀로 받기
                </a>
              )}
              <PdfButton fileName={`거래명세서_${head.customer.name}_${no}`} />
              <PrintButton />
            </>
          }
        >
          거래명세서 {no}{" "}
          {locked ? <Badge tone="ok">청구서 {billNo} 발행 · 잠김</Badge> : meta.state === "confirmed" ? <Badge tone="ok">{TRADE_DOC_STATES.confirmed} · 청구 전</Badge> : <Badge tone="warn">작성 중 · 오늘 밤 확정</Badge>}
        </PageTitle>
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
        {(meta.rev > 0 || meta.sentOn) && (
          <p className="mb-2 text-sm">
            {meta.rev > 0 && (
              <span className="mr-3">
                고침본 {meta.rev}번째 · 까닭: {meta.revNote}
              </span>
            )}
            {meta.sentOn && <span className="mr-3 text-[var(--muted)]">업체에 준 날 {meta.sentOn}</span>}
            {meta.resend && <Badge tone="warn">업체에 준 것은 고치기 전 판입니다. 이 고침본을 다시 주세요</Badge>}
          </p>
        )}
      </div>
      {!view.rows.length ? (
        <Empty>이 거래명세서에 남은 차가 없습니다(수리 건이 취소됨).</Empty>
      ) : head.form === "techbay" ? (
        <TradeSheet view={view} docNo={no} />
      ) : (
        <AppTradeSheet view={view} shop={await loadShopInfo(db)} buyer={{ name: head.customer.name, bizNo: head.customer.bizNo, contactName: head.customer.contactName }} docNo={no} date={head.doc.tradeOn.replaceAll("-", ".")} />
      )}
    </div>
  );
}
