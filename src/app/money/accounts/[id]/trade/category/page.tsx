// 거래명세서에 실은 차들의 견적 줄 항목 구분을 한꺼번에 다시 분류(대표 2026-12-03).
// 규칙대로 맞추기로 제안을 채워 미리 본 뒤 저장한다. 금액은 그대로이고, 저장하면 거래명세서 항목별 금액에 바로 반영된다.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { tradeStatement } from "@/modules/money/trade-statement";
import { LINE_CATEGORIES } from "@/modules/repair/estimate-rules";
import { canRecategorize, categoryOptions, estimatesOfStatements, recategorizeView } from "@/modules/repair/line-recategorize";
import { AssistForm } from "../../../../../_assist";
import { requireUser, userMessage } from "../../../../../_lib/session";
import { SubmitButton } from "../../../../../_submit";
import { buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../../../../_ui";
import { recategorizeAction } from "../../../../../repairs/recategorize-actions";
import { RecategorizeRows } from "../../../../../repairs/recategorize-rows";

export default async function TradeCategoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ st?: string | string[]; bill?: string; auto?: string; error?: string; notice?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래명세서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const picked = (Array.isArray(q.st) ? q.st : q.st ? [q.st] : []).filter(Boolean);
  let view;
  try {
    view = await tradeStatement(db, id, { billId: q.bill || null, statementIds: picked });
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const qs = new URLSearchParams();
  if (view.billId) qs.set("bill", view.billId);
  else for (const r of view.rows) qs.append("st", r.statementId);
  const query = qs.toString();
  const trade = `/money/accounts/${id}/trade${query ? `?${query}` : ""}`;
  const here = `/money/accounts/${id}/trade/category${query ? `?${query}` : ""}`;
  const estIds = await estimatesOfStatements(db, view.rows.map((r) => r.statementId));
  const ests = await recategorizeView(db, estIds);
  const byEst = new Map(ests.map((e) => [e.id, e]));
  const rows = view.rows
    .map((r, i) => ({ r, e: byEst.get(estIds[i] ?? "") }))
    .filter((x): x is { r: (typeof view.rows)[number]; e: (typeof ests)[number] } => !!x.e && x.e.lines.some((l) => l.approved !== false));
  const ok = canRecategorize(user);
  const differ = rows.reduce((t, x) => t + x.e.lines.filter((l) => l.approved !== false && !l.locked && l.suggested !== l.category).length, 0);
  return (
    <div>
      <PageTitle
        help="credit.tradeCategory"
        sub={
          <>
            {view.customer.name} · {rows.length}대 · 규칙과 다른 줄 {differ}개 · 금액은 그대로 두고 구분만 고칩니다
          </>
        }
        actions={
          <Link href={trade} className={buttonClass("secondary")}>
            거래명세서로 돌아가기
          </Link>
        }
      >
        항목 구분 다시 분류
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <Card title="차별 견적 줄 구분" help={{ kind: "panel", id: "trade.recategorize" }}>
        {!ok ? (
          <p className="text-sm text-[var(--muted)]">항목 구분은 상담원·공장장·회계 담당·대표가 고칩니다.</p>
        ) : rows.length ? (
          <AssistForm id={`trade-recat-${id}`} action={recategorizeAction} className="space-y-3">
            <input type="hidden" name="back" value={here} />
            <input type="hidden" name="done" value={trade} />
            <RecategorizeRows
              auto={q.auto === "1"}
              labels={LINE_CATEGORIES}
              options={categoryOptions(false)}
              ests={rows.map(({ r, e }) => ({
                id: e.id,
                title: `${r.plateNo} ${r.carName}`.trim(),
                sub: `${r.deliveredOn} 출고 · 견적 ${e.docNo} · 공급가액 ${r.supplyWon.toLocaleString("ko-KR")}원${r.work.length ? ` · ${r.work.join(" / ")}` : ""}`,
                // 승인 안 한 줄은 정비명세서에 없으므로 빼고 보여 준다
                lines: e.lines.filter((l) => l.approved !== false),
              }))}
            />
            <SubmitButton>구분 저장</SubmitButton>
          </AssistForm>
        ) : (
          <Empty>고른 차가 없습니다.</Empty>
        )}
      </Card>
    </div>
  );
}
