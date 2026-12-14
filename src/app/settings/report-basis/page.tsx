// 설정 › 보고서 기준(대표 2026-12-09 "박힌 기준을 설정으로"): 차종·부위 분석의 처리 방법 묶음·그림 부위 수, 관제 분석의 리드타임 구간.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { methodName } from "@/modules/repair/method-reg";
import { leadBins, loadReportBasis, METHOD_KEYS } from "@/modules/report/report-basis";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetReportBasisAction, saveReportBasisAction } from "./actions";

const METHOD_OPTS = METHOD_KEYS.map((k) => ({ value: k, label: methodName(k) }));

export default async function ReportBasisPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const b = await loadReportBasis(await getDb());
  const rows = [...b.groups, ...(b.groups.length < METHOD_KEYS.length ? [{ name: "", methods: [] as string[] }] : [])];
  const bins = leadBins(b.leadDays).map(([, l]) => l).join(" · ");
  return (
    <>
      <PageTitle help="settings.reportBasis" sub={`보고서가 숫자를 묶는 기준입니다. 바꾸면 보고서를 다시 열 때부터 이 기준으로 셉니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}>
        보고서 기준
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {canEdit ? (
        <AssistForm id="report-basis" action={saveReportBasisAction} className="space-y-4">
          <Card title="처리 방법 묶음(차종·부위 분석)" help={{ kind: "panel", id: "set.rbGroups" }}>
            <div className="grid gap-3 lg:grid-cols-2">
              {rows.map((g, i) => (
                <div key={g.name || "new"} className="rounded-md border border-[var(--line)] p-2">
                  <TextField help="rb.groupName" label={`${i + 1}번째 묶음`} name={`g${i}_name`} defaultValue={g.name} maxLength={12} placeholder={g.name ? "" : "새 묶음(비우면 없음)"} />
                  <CheckGroup help="rb.groupMethods" name={`g${i}_m`} options={METHOD_OPTS} defaultChecked={g.methods} />
                </div>
              ))}
            </div>
          </Card>
          <Card title="그림·구간" help={{ kind: "panel", id: "set.rbNums" }}>
            <div className="flex flex-wrap items-end gap-3">
              <NumberField help="rb.topParts" name="topParts" unit="곳" min={3} max={40} required defaultValue={b.topParts} />
              <TextField help="rb.leadDays" name="leadDays" defaultValue={b.leadDays.join(", ")} />
            </div>
            <p className="mt-2 text-xs text-[var(--muted)]">지금 리드타임 구간: {bins}</p>
          </Card>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        <Card title="지금 기준" help={{ kind: "panel", id: "set.rbGroups" }}>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {b.groups.map((g) => (
              <li key={g.name}>
                {g.name}: {g.methods.map((m) => methodName(m)).join(", ")}
              </li>
            ))}
            <li>그림 부위 {b.topParts}곳</li>
            <li>리드타임 구간: {bins}</li>
          </ul>
        </Card>
      )}
      {canEdit && (
        <form action={resetReportBasisAction} className="mt-3 text-xs">
          <SubmitButton variant="secondary">처음 값으로</SubmitButton>
          <span className="ml-2 text-[var(--muted)]">
            바꾼 기록은 <Link className="text-[var(--accent)] underline" href="/settings/history">설정 › 바꾼 이력</Link>에서 보고 되돌립니다.
          </span>
        </form>
      )}
    </>
  );
}
