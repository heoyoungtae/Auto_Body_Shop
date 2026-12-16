// 견적 줄 항목 구분 고치기(대표 2026-12-03): 발급·승인·출고한 견적도 금액은 그대로 두고 구분만 고친다.
import { redirectIfGone } from "../_gone";
import { getDb } from "@/db/runtime";
import { getEstimate } from "@/modules/repair/estimate";
import { LINE_CATEGORIES } from "@/modules/repair/estimate-rules";
import { canRecategorize, categoryOptions, recategorizeView } from "@/modules/repair/line-recategorize";
import { AssistForm } from "../../../../../_assist";
import { requireUser } from "../../../../../_lib/session";
import { SubmitButton } from "../../../../../_submit";
import { Card, Empty, ErrorBox, Notice, PageTitle } from "../../../../../_ui";
import { recategorizeAction } from "../../../../recategorize-actions";
import { RecategorizeRows } from "../../../../recategorize-rows";

export default async function EstimateCategoryPage({ params, searchParams }: { params: Promise<{ id: string; eid: string }>; searchParams: Promise<{ auto?: string; error?: string; notice?: string }> }) {
  const [{ id: roId, eid }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const db = await getDb();
  await redirectIfGone(db, roId, eid, "/category");
  let e;
  try {
    e = await getEstimate(db, eid);
  } catch (err) {
    return <ErrorBox message={(err as Error).message} />;
  }
  const [view] = await recategorizeView(db, [eid]);
  const here = `/repairs/${roId}/estimate/${eid}/category`;
  const ok = canRecategorize(user);
  return (
    <div>
      <PageTitle
        help="repairs.recategorize"
        crumbs={[{ label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` }, { label: `견적 ${e.docNo}`, href: `/repairs/${roId}/estimate/${eid}` }]}
        sub={
          <>
            견적 {e.docNo} · 금액은 그대로 두고 항목 구분만 고칩니다
            {view?.statementNos.length ? ` · 정비명세서 ${view.statementNos.join(", ")}에도 바로 반영` : ""}
          </>
        }
      >
        항목 구분 고치기
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <Card title="견적 줄 구분" help={{ kind: "panel", id: "est.recategorize" }}>
        {!ok ? (
          <p className="text-sm text-[var(--muted)]">항목 구분은 상담원·공장장·회계 담당·대표가 고칩니다.</p>
        ) : view?.lines.length ? (
          <AssistForm id={`recat-${eid}`} action={recategorizeAction} className="space-y-3">
            <input type="hidden" name="back" value={here} />
            <input type="hidden" name="done" value={`/repairs/${roId}/estimate/${eid}`} />
            <RecategorizeRows auto={q.auto === "1"} labels={LINE_CATEGORIES} options={categoryOptions(false)} ests={[{ id: view.id, title: `${e.rev}차 견적 ${e.docNo}`, lines: view.lines }]} />
            <SubmitButton>구분 저장</SubmitButton>
          </AssistForm>
        ) : (
          <Empty>견적 줄이 없습니다.</Empty>
        )}
      </Card>
    </div>
  );
}
