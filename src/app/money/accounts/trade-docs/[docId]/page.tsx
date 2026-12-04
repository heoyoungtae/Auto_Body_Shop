// 일자별 거래명세서(TS) 한 장 보기·인쇄(대표 2026-12-04). 양식은 업체 설정대로: 테크베이 = 테크베이 요구 양식(A4 가로), 나머지 = 우리 앱 양식(A4 세로).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { TRADE_FORMS } from "@/modules/money/ledger-rules";
import { tradeDocHead } from "@/modules/money/trade-doc";
import { tradeStatement } from "@/modules/money/trade-statement";
import { loadShopInfo } from "@/modules/platform/shop";
import { requireUser, userMessage } from "../../../../_lib/session";
import { Badge, buttonClass, Empty, ErrorBox, PageTitle } from "../../../../_ui";
import { PdfButton, PrintButton } from "../../../../reports/print-button";
import { AppTradeSheet } from "../../app-trade-sheet";
import { TradeSheet } from "../../trade-sheet";

export default async function TradeDocPage({ params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params;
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
                  작업내용 고치기
                </Link>
              )}
              {head.form === "techbay" && view.rows.length > 0 && (
                <a href={`/api/trade-statement/${cid}?${st}`} className={buttonClass("secondary")}>
                  엑셀로 받기
                </a>
              )}
              <PdfButton fileName={`거래명세서_${head.customer.name}_${head.doc.tradeOn}`} />
              <PrintButton />
            </>
          }
        >
          거래명세서 {head.doc.docNo} {locked ? <Badge tone="ok">청구서 {billNo} 발행 · 잠김</Badge> : <Badge tone="warn">청구 전</Badge>}
        </PageTitle>
        <p className="text-xs text-[var(--muted)]">
          양식은 설정 › 돈·구매 기준 › 거래처 청구에서 업체마다 고릅니다.{" "}
          <Link href="/settings/money-basis?tab=ledger" className="text-[var(--accent)]">
            양식 바꾸기
          </Link>
        </p>
      </div>
      {!view.rows.length ? (
        <Empty>이 거래명세서에 남은 차가 없습니다(수리 건이 취소됨).</Empty>
      ) : head.form === "techbay" ? (
        <TradeSheet view={view} />
      ) : (
        <AppTradeSheet view={view} shop={await loadShopInfo(db)} buyer={{ name: head.customer.name, bizNo: head.customer.bizNo, contactName: head.customer.contactName }} docNo={head.doc.docNo} date={head.doc.tradeOn.replaceAll("-", ".")} />
      )}
    </div>
  );
}
