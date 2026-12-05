// 설정 › 인사 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 4묶음).
// 작업 배정(공정별 필요 역량·자동 배정 대상·차례), 신입 온보딩 항목, 인사 평가·퇴직 점검 항목 이름, 인사 숫자 기준(정책값)을 보고 고친다.
// 휴가 종류·역량 단계는 근태 계산·법령과 묶여 있어 보기만 한다.
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { DEFAULT_POLICY, loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import { seoulDateTime } from "@/modules/platform/time";
import { processLabel } from "@/modules/repair/work-rules";
import { LEAVE_KINDS } from "@/modules/staff/leave-rules";
import { ASSIGN_ORDERS, ASSIGN_POOLS, defaultPeopleBasis, type PeopleBasis } from "@/modules/staff/people-basis";
import { isDefaultPeople, loadPeopleBasis, peopleBasisHistory } from "@/modules/staff/people-basis-store";
import { LEVELS, SKILLS } from "@/modules/staff/rules";
import { AssistForm } from "../../_assist";
import { NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetPeopleAction, revertPeopleAction, saveAssignAction, saveEvalAction, saveItemsAction } from "./actions";
import { CRITERIA, EVAL_DEFAULTS, loadEvalOpts } from "@/modules/staff/work-eval";

const TABS = [
  { k: "", label: "작업 배정" },
  { k: "onboard", label: "신입 온보딩" },
  { k: "items", label: "평가·퇴직 항목" },
  { k: "numbers", label: "숫자 기준" },
  { k: "eval", label: "작업 효율 평가" },
  { k: "view", label: "보기만" },
  { k: "history", label: "바꾼 이력" },
] as const;

const NUMBER_KEYS: PolicyKey[] = [
  "competency.min_solo_level",
  "competency.mentor_level",
  "competency.inspector_level",
  "hr.onboard_window_days",
  "hr.training_hire_due_days",
  "hr.training_hire_window_days",
  "hr.training_effect_days",
  "hr.training_pass_score",
  "hr.training_remind_days",
  "leave.overtime_after_days",
  "leave.late_report_days",
  "leave.sick_proof_days",
];

export default async function PeopleBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const pb = await loadPeopleBasis(await getDb());
  const tab = TABS.some((t) => t.k === q.tab) ? (q.tab as string) : "";
  return (
    <>
      <PageTitle help="settings.peopleBasis" std="STD-11" sub={`작업 배정, 신입 온보딩, 인사 평가·퇴직 점검 항목, 인사 숫자 기준을 보고 고칩니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}>
        인사 기준
      </PageTitle>
      <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="인사 기준 탭">
        {TABS.map((t) => (
          <Link key={t.k} href={t.k ? `/settings/people-basis?tab=${t.k}` : "/settings/people-basis"} className={buttonClass(t.k === tab ? "primary" : "secondary")} aria-current={t.k === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {tab === "" && <AssignCard pb={pb} canEdit={canEdit} />}
      {tab === "onboard" && <OnboardCard pb={pb} canEdit={canEdit} />}
      {tab === "items" && <ItemsCards pb={pb} canEdit={canEdit} />}
      {tab === "numbers" && <NumbersCard canEdit={canEdit} />}
      {tab === "eval" && <EvalCard canEdit={canEdit} />}
      {tab === "view" && <ViewCard />}
      {tab === "history" && <HistoryCard canEdit={canEdit} />}
    </>
  );
}

function ResetForm({ which, label }: { which: string; label: string }) {
  return (
    <form action={resetPeopleAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

const skillOpts = [{ value: "", label: "역량 확인 안 함" }, ...Object.entries(SKILLS).map(([value, label]) => ({ value, label }))];

function AssignCard({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  const changed = !isDefaultPeople(pb, "processSkill") || !isDefaultPeople(pb, "assignPool") || !isDefaultPeople(pb, "assignOrder");
  return (
    <div className="max-w-4xl">
      <Card title="작업 배정" help={{ kind: "panel", id: "set.pbAssign" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">
          견적 승인 때 작업 지시서를 저절로 만들면(설정 › 간소화) 공정마다 일이 가장 적은 사람 가운데 그 공정의 역량이 단독 배정 기준(숫자 기준 탭) 이상인 사람에게 맡깁니다. 공장장이 손으로 정할 때도 같은 역량 표로 확인합니다.
        </p>
        {canEdit ? (
          <AssistForm id="pb-assign" action={saveAssignAction} className="space-y-3">
            <RadioRow help="pb.pool" name="assignPool" defaultValue={pb.assignPool} options={Object.entries(ASSIGN_POOLS).map(([value, label]) => ({ value, label }))} />
            <RadioRow help="pb.order" name="assignOrder" defaultValue={pb.assignOrder} options={Object.entries(ASSIGN_ORDERS).map(([value, label]) => ({ value, label }))} />
            {Object.keys(pb.processSkill).map((p) => (
              <SelectField key={p} help="pb.skill" name={`skill_${p}`} label={processLabel(p)} defaultValue={pb.processSkill[p]} options={skillOpts} />
            ))}
            <SubmitButton>작업 배정 저장</SubmitButton>
          </AssistForm>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-[var(--muted)]">자동 배정 대상</dt>
            <dd>{ASSIGN_POOLS[pb.assignPool]}</dd>
            <dt className="text-[var(--muted)]">차례</dt>
            <dd>{ASSIGN_ORDERS[pb.assignOrder]}</dd>
            {Object.entries(pb.processSkill).map(([p, sk]) => (
              <div key={p} className="contents">
                <dt className="text-[var(--muted)]">{processLabel(p)}</dt>
                <dd>{sk ? SKILLS[sk] : "역량 확인 안 함"}</dd>
              </div>
            ))}
          </dl>
        )}
        {canEdit && changed && <ResetForm which="assign" label="작업 배정을 처음 값으로" />}
      </Card>
    </div>
  );
}

function OnboardCard({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  const def = defaultPeopleBasis().onboard;
  return (
    <div>
      <Card title="신입 온보딩 항목(F-11-09)" help={{ kind: "panel", id: "set.pbOnboard" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">항목은 명부·서류·교육·역량 기록을 보고 저절로 체크되므로 더하거나 지우지 않고 이름·기한·누가만 고칩니다. 기한은 입사일부터 셉니다.</p>
        {canEdit ? (
          <AssistForm id="pb-onboard" action={saveItemsAction} className="space-y-2">
            <input type="hidden" name="which" value="onboard" />
            {Object.entries(pb.onboard).map(([k, v]) => (
              <div key={k} className="fld-pair">
                <TextField help="pb.itemLabel" name={`label_${k}`} required defaultValue={v.label} placeholder={def[k as keyof typeof def].label} />
                <NumberField help="pb.day" name={`day_${k}`} required min={0} max={365} unit="일" defaultValue={v.day} />
                <TextField help="pb.who" name={`who_${k}`} defaultValue={v.who} />
              </div>
            ))}
            <SubmitButton>온보딩 항목 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {Object.entries(pb.onboard).map(([k, v]) => (
              <li key={k} className="py-1">
                {v.label} <span className="text-xs text-[var(--muted)]">· 입사 {v.day}일 안 · {v.who}</span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && !isDefaultPeople(pb, "onboard") && <ResetForm which="onboard" label="온보딩 항목을 처음 값으로" />}
      </Card>
    </div>
  );
}

function ItemsCards({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card title="인사 평가 항목" help={{ kind: "panel", id: "set.pbReview" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">항목마다 앱 기록(역량·재작업·5S·근태·제안)으로 점수를 제안하므로 이름과 근거 글만 고칩니다.</p>
        {canEdit ? (
          <AssistForm id="pb-review" action={saveItemsAction} className="space-y-2">
            <input type="hidden" name="which" value="review" />
            {Object.entries(pb.review).map(([k, v]) => (
              <div key={k} className="fld-pair">
                <TextField help="pb.itemLabel" name={`label_${k}`} required defaultValue={v.label} />
                <TextField help="pb.std" name={`std_${k}`} defaultValue={v.std} />
              </div>
            ))}
            <SubmitButton>평가 항목 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {Object.values(pb.review).map((v) => (
              <li key={v.label} className="py-1">
                {v.label} <span className="text-xs text-[var(--muted)]">({v.std})</span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && !isDefaultPeople(pb, "review") && <ResetForm which="review" label="평가 항목을 처음 값으로" />}
      </Card>
      <Card title="퇴직 점검 항목" help={{ kind: "panel", id: "set.pbExit" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">누가 확인하는지는 권한과 묶여 있어 그대로이고 이름만 고칩니다.</p>
        {canEdit ? (
          <AssistForm id="pb-exit" action={saveItemsAction} className="space-y-2">
            <input type="hidden" name="which" value="exit" />
            {Object.entries(pb.exit).map(([k, v]) => (
              <TextField key={k} help="pb.itemLabel" name={`label_${k}`} required defaultValue={v.label} />
            ))}
            <SubmitButton>퇴직 점검 항목 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {Object.values(pb.exit).map((v) => (
              <li key={v.label} className="py-1">
                {v.label}
              </li>
            ))}
          </ul>
        )}
        {canEdit && !isDefaultPeople(pb, "exit") && <ResetForm which="exit" label="퇴직 점검 항목을 처음 값으로" />}
      </Card>
    </div>
  );
}

async function NumbersCard({ canEdit }: { canEdit: boolean }) {
  const p = await loadPolicy(await getDb());
  return (
    <div className="max-w-3xl">
      <Card title="인사 숫자 기준" help={{ kind: "panel", id: "set.pbNumbers" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">숫자 기준은 정책값에 있습니다(바꾸면 시행일·이력이 남음). {canEdit ? "✎를 누르면 정책값 화면에서 고칩니다." : "바꾸는 것은 대표가 합니다."}</p>
        <ul className="divide-y divide-[var(--line)] text-sm">
          {NUMBER_KEYS.map((k) => {
            const d = DEFAULT_POLICY[k];
            return (
              <li key={k} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  {d.label}
                  {p[k] !== d.value && <span className="ml-1 text-xs text-[var(--muted)]">(처음 {d.value})</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <b className="tabular-nums">
                    {p[k].toLocaleString("ko-KR")}
                    <span className="ml-0.5 font-normal text-[var(--muted)]">{d.unit}</span>
                  </b>
                  {canEdit && (
                    <Link href={`/settings/policies?key=${k}`} className={buttonClass("secondary")} aria-label={`${d.label} 고치기`} title="정책값에서 고치기">
                      ✎
                    </Link>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

function ViewCard() {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title={`근태 종류 ${Object.keys(LEAVE_KINDS).length}가지`} help={{ kind: "panel", id: "set.pbView" }}>
        <p className="text-sm">{Object.values(LEAVE_KINDS).map((k) => k.label).join(" · ")}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">연차 계산·급여·근로기준법과 묶여 있어 보기만 합니다. 연차 일수·경조휴가는 정책값에 있습니다.</p>
      </Card>
      <Card title="역량 단계" help={{ kind: "panel", id: "set.pbView" }}>
        <ul className="text-sm">
          {Object.entries(LEVELS).map(([n, l]) => (
            <li key={n}>
              {n}단계 {l.label} <span className="text-xs text-[var(--muted)]">— {l.can}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[var(--muted)]">역량 표(F-11-02)의 단계 이름입니다. 직무 이름은 직무기술서에서 봅니다.</p>
      </Card>
    </div>
  );
}

async function HistoryCard({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const hs = await peopleBasisHistory(db);
  const ids = [...new Set(hs.map((h) => h.by))];
  const names = new Map((ids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids)) : []).map((u) => [u.id, u.name]));
  return (
    <div className="max-w-3xl">
      <Card title="인사 기준 바꾼 이력" help={{ kind: "panel", id: "set.pbHistory" }}>
        {hs.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {hs.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertPeopleAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이 바꿈 되돌리기</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로). 숫자 기준을 바꾼 이력은 정책값 화면에 있습니다.</p>
        )}
      </Card>
    </div>
  );
}

/** 작업 효율 평가 기준(대표 2026-12-05). 설명(목적·방법·기준·조건·판정)은 ? 도움말에 */
async function EvalCard({ canEdit }: { canEdit: boolean }) {
  const o = await loadEvalOpts(await getDb());
  const num = (help: Parameters<typeof NumberField>[0]["help"], name: string, v: number, unit: string, min = 0, max = 10000, label?: string) => (
    <NumberField help={help} name={name} label={label} unit={unit} min={min} max={max} required defaultValue={v} />
  );
  if (!canEdit)
    return (
      <Card title="작업 효율 평가 기준" help={{ kind: "panel", id: "set.workEval" }}>
        <ul className="text-sm">
          <li>배점: {CRITERIA.map((c) => `${c.label} ${o.weights[c.k]}`).join(" · ")}</li>
          <li>평가 조건: 유효 작업 {o.minTasks}건 이상</li>
          <li>판정: A {o.grades.A}점 · B {o.grades.B}점 · C {o.grades.C}점 이상, 나머지 D</li>
        </ul>
      </Card>
    );
  return (
    <Card title="작업 효율 평가 기준" help={{ kind: "panel", id: "set.workEval" }}>
      <AssistForm id="work-eval" action={saveEvalAction} className="space-y-3 text-sm">
        <fieldset>
          <legend>배점(합 100)</legend>
          <div className="flex flex-wrap gap-3">{CRITERIA.map((c) => <div key={c.k}>{num("eval.weight", `w_${c.k}`, o.weights[c.k], "점", 0, 100, c.label)}</div>)}</div>
        </fieldset>
        <fieldset>
          <legend>평가 조건·이상 기록</legend>
          <div className="flex flex-wrap gap-3">
            <div>{num("eval.minTasks", "minTasks", o.minTasks, "건", 1, 1000)}</div>
            <div>{num("eval.minMinutes", "minMinutes", o.minMinutes, "분", 0, 120)}</div>
            <div>{num("eval.maxHours", "maxHours", o.maxHours, "시간", 1, 72)}</div>
            <div>{num("eval.batchSeconds", "batchSeconds", o.batchSeconds, "초", 1, 3600)}</div>
            <div>{num("eval.batchCount", "batchCount", o.batchCount, "건", 2, 100)}</div>
          </div>
        </fieldset>
        <fieldset>
          <legend>점수 기준</legend>
          <div className="flex flex-wrap gap-3">
            <div>{num("eval.baselineDays", "baselineDays", o.baselineDays, "일", 7, 3650)}</div>
            <div>{num("eval.baselineMin", "baselineMin", o.baselineMin, "건", 1, 100)}</div>
            <RadioRow help="eval.byBody" name="byBody" defaultValue={o.byBody ? "on" : "off"} options={[{ value: "on", label: "차형마다 따로" }, { value: "off", label: "모든 차형 함께" }]} />
            <div>{num("eval.bodyMin", "bodyMin", o.bodyMin, "건", 1, 100)}</div>
            <div>{num("eval.redoZero", "redoZero", o.redoZero, "%", 1, 100)}</div>
            <div>{num("eval.speedTop", "speedTop", o.speedTop, "", 1, 1000)}</div>
            <div>{num("eval.speedZero", "speedZero", o.speedZero, "", 0, 1000)}</div>
            <div>{num("eval.multiMin", "multiMin", o.multiMin, "건", 1, 100)}</div>
          </div>
        </fieldset>
        <fieldset>
          <legend>판정 기준(총점 이상)</legend>
          <div className="flex flex-wrap gap-3">
            <div>{num("eval.grade", "gA", o.grades.A, "점", 1, 100, "A")}</div>
            <div>{num("eval.grade", "gB", o.grades.B, "점", 1, 100, "B")}</div>
            <div>{num("eval.grade", "gC", o.grades.C, "점", 1, 100, "C")}</div>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <SubmitButton>저장</SubmitButton>
          <SubmitButton variant="secondary" name="intent" value="reset" noValidate>
            처음 값으로
          </SubmitButton>
          <Link href="/reports/workeval" className={buttonClass("secondary")}>
            작업 효율 평가 보기
          </Link>
        </div>
        <p className="text-xs text-[var(--muted)]">처음 값: {CRITERIA.map((c) => `${c.label} ${EVAL_DEFAULTS.weights[c.k]}`).join(" · ")}, 판정 {EVAL_DEFAULTS.grades.A}·{EVAL_DEFAULTS.grades.B}·{EVAL_DEFAULTS.grades.C}</p>
      </AssistForm>
    </Card>
  );
}
