import Link from "@/app/_link";
import { WORKPLACE_KINDS } from "@/db/schema";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { listWorkplaces, WORKPLACE_KIND_LABEL, WORKPLACE_NAME_SUGGEST } from "@/modules/platform/branch";
import { staffOptions } from "@/modules/quality/qms";
import { AssistForm } from "../../_assist";
import { NumberField, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../_ui";
import { learnOpts, loadLearn, loadPlan } from "@/modules/dashboard/floor-store";
import { TASK_KIND, zoneLearn, type FloorLearn, type LearnOpts } from "@/modules/dashboard/floor-learn";
import { planWpRows, type PlanWpRow } from "@/modules/dashboard/floor-plan";
import { MiniSelect } from "../../_input";
import { HelpButton } from "../../_help-drawer";
import type { FieldHelpKey } from "@/modules/help/fields";
import { LearnForm } from "./learn-form";
import { saveLearnKindsAction } from "./actions";
import { fromPlanAction, saveWorkplaceAction, toggleWorkplaceAction } from "./actions";
import { KindNameFields } from "./kind-name";

/** 작업장: 같은 부지 안의 작업 공간·보관 장소 목록(본점·지점 구분 1단계, 대표 결정 2026-11-19) */
export default async function WorkplacesPage({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string; notice?: string }> }) {
  const { edit, error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "workplace.edit");
  const db = await getDb();
  const [rows, staff, { plan }, learn, lo] = await Promise.all([listWorkplaces(db), canEdit ? staffOptions(db) : Promise.resolve([]), loadPlan(db), loadLearn(db), learnOpts(db)]);
  const planRows = canEdit ? planWpRows(plan, rows, zoneLearn(plan, learn, lo)) : [];
  const planTodo = planRows.filter((r) => !r.linkedName && (!r.existingId || r.linkable));
  const editing = canEdit && edit ? rows.find((r) => r.id === edit) : undefined;
  const nextOrder = (Math.max(0, ...rows.map((r) => r.sortOrder)) || 0) + 10;
  const kinds = WORKPLACE_KINDS.map((k) => ({ value: k, label: WORKPLACE_KIND_LABEL[k] }));
  return (
    <>
      <PageTitle help="settings.workplaces" std="STD-08" sub="같은 부지 안의 작업 공간과 보관 장소입니다. 공정 배정·설비 위치·5S 구역이 이 목록을 씁니다.">
        작업장
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <Card title="작업장 목록" help={{ kind: "panel", id: "set.workplaces" }}>
          {rows.length === 0 ? (
            <Empty>아직 등록한 작업장이 없습니다. {canEdit ? "오른쪽에서 첫 작업장을 등록하세요." : "공장장·대표가 등록합니다."}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                    <th className="py-1.5 pr-3 font-medium">순서</th>
                    <th className="py-1.5 pr-3 font-medium">이름</th>
                    <th className="py-1.5 pr-3 font-medium">종류</th>
                    <th className="py-1.5 pr-3 text-right font-medium">자리</th>
                    <th className="py-1.5 pr-3 font-medium">담당</th>
                    <th className="py-1.5 pr-3 font-medium">메모</th>
                    {canEdit && <th className="py-1.5" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rows.map((r) => (
                    <tr key={r.id} className={editing?.id === r.id ? "bg-[var(--accent-soft)]" : r.active ? undefined : "text-[var(--muted)]"}>
                      <td className="py-1.5 pr-3 tabular-nums">{r.sortOrder}</td>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                        {r.name} {!r.active && <Badge>사용 중지</Badge>}
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{WORKPLACE_KIND_LABEL[r.kind]}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{r.bays || "—"}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{r.managerName ?? "—"}</td>
                      <td className="py-1.5 pr-3">{r.note}</td>
                      {canEdit && (
                        <td className="py-1.5 text-right whitespace-nowrap">
                          <Link href={`/settings/workplaces?edit=${r.id}#form`} className="mr-3 text-[var(--accent)] hover:underline">
                            고치기
                          </Link>
                          <form action={toggleWorkplaceAction} className="inline">
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="active" value={r.active ? "0" : "1"} />
                            <button type="submit" className="text-[var(--accent)] hover:underline">
                              {r.active ? "사용 중지" : "다시 쓰기"}
                            </button>
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div id="form" className="space-y-4">
          {canEdit && planTodo.length > 0 && <FromPlanCard rows={planTodo} kinds={kinds} learn={learn} />}
          {canEdit && <LearnKindsCard lo={lo} learn={learn} kinds={kinds} />}
          {canEdit ? (
            <Card title={editing ? `'${editing.name}' 고치기` : "새 작업장"} help={{ kind: "panel", id: "set.workplaces" }}>
              <AssistForm key={editing?.id ?? "new"} id={`workplace-${editing?.id ?? "new"}`} action={saveWorkplaceAction} className="space-y-3">
                {editing && <input type="hidden" name="id" value={editing.id} />}
                <KindNameFields kinds={kinds} suggest={WORKPLACE_NAME_SUGGEST} defaultKind={editing?.kind} defaultName={editing?.name} />
                <NumberField help="wp.bays" name="bays" unit="자리" min={0} max={50} defaultValue={editing?.bays ?? 1} />
                <SelectField
                  help="wp.manager"
                  name="managerId"
                  placeholder="정하지 않음"
                  defaultValue={editing?.managerId ?? ""}
                  options={staff.map((s) => ({ value: s.id, label: s.name }))}
                />
                <NumberField help="wp.sortOrder" name="sortOrder" min={0} max={999} defaultValue={editing?.sortOrder ?? nextOrder} />
                <TextField help="wp.note" name="note" defaultValue={editing?.note} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{editing ? "저장" : "등록"}</SubmitButton>
                  {editing && (
                    <Link href="/settings/workplaces" className={buttonClass("secondary")}>
                      닫기
                    </Link>
                  )}
                </div>
              </AssistForm>
            </Card>
          ) : (
            <Card title="쓰는 법" help={{ kind: "panel", id: "set.workplaces" }}>
              <p className="text-sm text-[var(--muted)]">작업장은 공장장·대표가 등록합니다. 빠진 곳이나 이름이 다른 곳이 있으면 공장장에게 알려 주세요.</p>
            </Card>
          )}
          <Card title="작업장과 지점의 차이" help={{ kind: "panel", id: "set.workplaces" }}>
            <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--muted)]">
              <li>같은 부지(같은 주소) 안의 판금동·도장 부스·세차장은 모두 작업장입니다.</li>
              <li>떨어진 곳이 부품·도료를 보관만 하면 하치장 신고 뒤 종류 &lsquo;보관(창고)&rsquo;로 넣습니다.</li>
              <li>떨어진 주소에서 수리 작업까지 하면 작업장이 아니라 지점입니다(별도 사업자·정비업 등록). 대표에게 알려 주세요.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

/** 관제 작업 → 방 종류(대표 2026-12-09 "박힌 기준을 설정으로"). 최소 횟수·비율·읽는 차 수는 정책값 */
function LearnKindsCard({ lo, learn, kinds }: { lo: LearnOpts; learn: FloorLearn | null; kinds: { value: string; label: string }[] }) {
  const names = [...new Set([...Object.keys(TASK_KIND), ...Object.keys(lo.kinds), ...Object.keys(learn?.byTask ?? {})])];
  return (
    <Card title="관제 작업으로 방 종류 맞추기" help={{ kind: "panel", id: "set.wpLearnKinds" }}>
      <form action={saveLearnKindsAction} className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          {names.map((t) => (
            <div key={t}>
              <input type="hidden" name="tasks" value={t} />
              <SelectField help="wp.learnKind" label={`관제 '${t}'`} name={`kind:${t}`} defaultValue={lo.kinds[t] ?? ""} placeholder="쓰지 않음" options={kinds} />
            </div>
          ))}
        </div>
        <p className="text-xs text-[var(--muted)]">
          한 방에서 {lo.min}번 넘게, 그 방 작업의 {Math.round(lo.share * 100)}% 넘게 한 작업으로 종류를 맞춥니다(숫자는 <Link className="text-[var(--accent)] underline" href="/settings/policies?key=floor.learn_min">정책값</Link>).
        </p>
        <SubmitButton variant="secondary">저장</SubmitButton>
      </form>
    </Card>
  );
}

function HeadHelp({ id, label }: { id: FieldHelpKey; label: string }) {
  return (
    <th className="py-1 pr-2 font-medium">
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        {label}
        <HelpButton topic={{ kind: "field", id }} name={label} />
      </span>
    </th>
  );
}

/** 배치도 구역으로 작업장 한 번에 등록(대표 2026-12-05). 처음 체크·종류·자리 수는 구역 바탕색·쓰임으로 짐작 */
function FromPlanCard({ rows, kinds, learn }: { rows: PlanWpRow[]; kinds: { value: string; label: string }[]; learn: FloorLearn | null }) {
  return (
    <Card title="배치도에서 한 번에 등록" help={{ kind: "panel", id: "set.wpFromPlan" }}>
      <p className="mb-2 text-xs text-[var(--muted)]">
        <Link href="/settings/floor-plan" className="text-[var(--accent)] hover:underline">
          설정 › 배치도
        </Link>
        의 구역입니다. 체크·종류·자리를 확인하고 &lsquo;등록&rsquo;을 누르세요.
      </p>
      <LearnForm back="/settings/workplaces" learn={learn} />
      <form action={fromPlanAction} className="space-y-2">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
              <HeadHelp id="wp.fromPlan" label="등록" />
              <th className="py-1 pr-2 font-medium">구역</th>
              <HeadHelp id="wp.fromPlanKind" label="종류" />
              <HeadHelp id="wp.fromPlanBays" label="자리" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {rows.map((r) => (
              <tr key={r.zoneId} title={r.why}>
                <td className="py-1 pr-1 align-top">
                  <input type="checkbox" name={`on_${r.zoneId}`} value="1" defaultChecked={r.on} aria-label={`${r.name} 등록`} className="mt-2 h-5 w-5" data-assist="grid" />
                </td>
                <td className="py-1 pr-2 align-top">
                  <div className="mt-1.5 font-medium whitespace-nowrap">{r.name}</div>
                  <div className="text-[11px] leading-tight text-[var(--muted)]">{r.existingId ? "같은 이름 작업장 있음 · 잇기만" : r.why}</div>
                  {r.evidence && <div className="text-[11px] leading-tight text-[var(--muted)]">{r.evidence}</div>}
                </td>
                <td className="py-1 pr-2 align-top">{r.existingId ? <span className="mt-1.5 inline-block text-[var(--muted)]">그대로</span> : <MiniSelect help="wp.fromPlanKind" name={`kind_${r.zoneId}`} defaultValue={r.kind} options={kinds} />}</td>
                <td className="py-1 align-top">
                  {!r.existingId && (
                    <input type="number" name={`bays_${r.zoneId}`} min={0} max={50} defaultValue={r.bays} aria-label={`${r.name} 자리 수`} data-assist="grid" className="h-9 w-14 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm tabular-nums" />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <SubmitButton>등록</SubmitButton>
      </form>
    </Card>
  );
}
