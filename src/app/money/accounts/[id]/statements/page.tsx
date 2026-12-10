import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { repairStatement } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { tradeStatement } from "@/modules/money/trade-statement";
import { requireUser, userMessage } from "../../../../_lib/session";
import { Empty, ErrorBox, PageTitle } from "../../../../_ui";
import { PrintButton } from "../../../../reports/print-button";
import { backFrom } from "../../../../_back-from";
import { StatementSheet, type StatementSnap } from "../../../../repairs/statement-sheet";
import { FitPaperBar } from "../../../../_fit-paper";

/** 정비명세서 한꺼번에 인쇄: 거래명세서에 실은 차들의 법정 정비명세서(별지 제89호의2)를 이어서 한 번에 뽑는다 */
export default async function StatementsPrint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ st?: string | string[]; bill?: string; back?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">상담원·공장장·회계 담당·대표가 뽑습니다.</p>;
  const db = await getDb();
  const picked = (Array.isArray(q.st) ? q.st : q.st ? [q.st] : []).filter(Boolean);
  let view;
  try {
    view = await tradeStatement(db, id, { billId: q.bill || null, statementIds: picked });
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const ids = view.rows.map((r) => r.statementId);
  const rows = ids.length ? await db.select().from(repairStatement).where(inArray(repairStatement.id, ids)) : [];
  const sts = ids.map((sid) => rows.find((r) => r.id === sid)).filter((r): r is (typeof rows)[number] => !!r);
  const back = `/money/accounts/${id}/trade${q.bill ? `?bill=${encodeURIComponent(q.bill)}` : picked.length ? `?${picked.map((s) => `st=${encodeURIComponent(s)}`).join("&")}` : ""}`;
  const from = backFrom(q.back);
  return (
    <div>
      <div className="no-print mb-4 print:hidden">
        <PageTitle
          help="credit.statements"
          crumbs={from ? [{ label: view.customer.name, href: `/money/accounts/ledger?c=${id}` }, { label: from.label, href: from.href }] : [{ label: view.customer.name, href: `/money/accounts/${id}` }, { label: "거래명세서", href: back }]}
          sub={`${view.customer.name} · ${sts.length}대 · 법정 서식 별지 제89호의2. 차마다 한 장씩 이어서 나옵니다(2부가 필요하면 인쇄 창에서 매수 2).`}
          actions={
            <>
              {sts.length > 0 && <PrintButton />}
            </>
          }
        >
          정비명세서 한꺼번에 인쇄
        </PageTitle>
      </div>
      {sts.length > 0 && <FitPaperBar />}
      {sts.length ? (
        sts.map((st, i) => (
          <div key={st.id} data-paper-page className={i ? "print-page mt-6" : ""}>
            <StatementSheet st={st} s={st.snapshot as StatementSnap} paper />
          </div>
        ))
      ) : (
        <Empty>고른 차가 없습니다.</Empty>
      )}
    </div>
  );
}
