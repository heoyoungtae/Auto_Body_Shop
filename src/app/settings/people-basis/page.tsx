// 설정 › 인사 기준(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 4묶음).
// 작업 배정(공정별 필요 역량·자동 배정 대상·차례), 신입 온보딩 항목, 인사 평가·퇴직 점검 항목 이름, 인사 숫자 기준(정책값)을 보고 고친다.
// 휴가 종류·역량 단계는 근태 계산·법령과 묶여 있어 보기만 한다.
import Link from "@/app/_link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser, staffDocument, staffProfile } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { DEFAULT_POLICY, loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import { seoulDateTime } from "@/modules/platform/time";
import { processLabel } from "@/modules/repair/work-rules";
import { LEAVE_KINDS } from "@/modules/staff/leave-rules";
import { ASSIGN_ORDERS, ASSIGN_POOLS, BOARD_FILTERS, defaultPeopleBasis, deptOf, onSkills, skillLabel, skillUses, type PeopleBasis } from "@/modules/staff/people-basis";
import { isDefaultPeople, loadPeopleBasis, peopleBasisHistory } from "@/modules/staff/people-basis-store";
import { AssistForm } from "../../_assist";
import { RevealRows } from "../../_reveal-rows";
import { CheckGroup, InlineAmount, InlineChecks, InlineSelect, InlineMonth, InlineText, NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetPeopleAction, revertPeopleAction, saveAssignAction, saveDeptsAction, saveNoOtPayAction, saveOwnerAction, saveEvalAction, saveItemsAction, saveSkillBookAction } from "./actions";
import { OwnerPastForm } from "./owner-past";
import { CRITERIA, EVAL_DEFAULTS, loadEvalOpts } from "@/modules/staff/work-eval";

const TABS = [
  { k: "", label: "작업 배정" },
  { k: "skills", label: "역량 직무·단계" },
  { k: "onboard", label: "신입 온보딩" },
  { k: "items", label: "평가·퇴직 항목" },
  { k: "depts", label: "부서" },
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
  "leave.weekly_ot_cap",
  "pay.fixed_ot_as_base",
  "pay.ins_by_company",
  "pay.tax_by_company",
  "pay.year_end_by_company",
  "pay.ot_hour_pay",
  "pay.ot_legal_warn",
  "hr.contract_end_notice_days",
  "hr.daily_regular_months",
  "hr.daily_gap_days",
  "hr.daily_ins_days",
  "hr.daily_ins_hours",
  "ins.daily_pension_pay",
  "tax.daily_deduct",
  "tax.daily_rate",
  "tax.daily_credit",
  "tax.small_skip",
  "leave.overtime_after_days",
  "leave.late_report_days",
  "leave.sick_proof_days",
];

export default async function PeopleBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string; oh?: string }> }) {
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
      {tab === "skills" && <SkillBookCard pb={pb} canEdit={canEdit} />}
      {tab === "onboard" && <OnboardCard pb={pb} canEdit={canEdit} />}
      {tab === "items" && <ItemsCards pb={pb} canEdit={canEdit} />}
      {tab === "depts" && <DeptCard pb={pb} canEdit={canEdit} />}
      {tab === "numbers" && (
        <div className="space-y-4">
          <div className="grid items-start gap-4 xl:grid-cols-[auto_minmax(0,1fr)]">
            <OwnerCard pb={pb} canEdit={canEdit} showHist={q.oh === "1"} isOwnerRole={user.roles.includes("owner")} />
            <NoOtPayCard pb={pb} canEdit={canEdit} />
          </div>
          <NumbersCard canEdit={canEdit} />
        </div>
      )}
      {tab === "eval" && <EvalCard canEdit={canEdit} />}
      {tab === "view" && <ViewCard pb={pb} />}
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

const skillOpts = (pb: PeopleBasis) => [{ value: "", label: "역량 확인 안 함" }, ...onSkills(pb).map((x) => ({ value: x.key, label: x.label }))];

const inCls = "h-9 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm";

/** 역량 직무·단계(대표 2026-12-06 "제안대로 진행"): 역량 표의 열(직무)과 단계 뜻, 작업 보드 거르기, 관제 실적 알림 */
function SkillBookCard({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  const uses = skillUses(pb, processLabel);
  const changed = (["skills", "levels", "boardFilter", "rscAlertMin"] as const).some((k) => !isDefaultPeople(pb, k));
  const body = (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div>
        <h3 className="mb-1 text-sm font-semibold">직무(역량 표의 열)</h3>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className="w-14 py-1">차례</th>
              <th className="py-1">이름</th>
              <th className="py-1">쓰는 곳</th>
              <th className="w-12 py-1 text-center">켜기</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {pb.skills.map((x, i) => (
              <tr key={x.key} className={x.on ? "" : "text-[var(--muted)]"}>
                <td className="py-1 pr-1">{canEdit ? <input name={`order_${x.key}`} type="number" min={1} max={99} defaultValue={i + 1} aria-label={`${x.label} 차례`} className={inCls} data-assist="grid" /> : i + 1}</td>
                <td className="py-1 pr-1">{canEdit ? <input name={`label_${x.key}`} defaultValue={x.label} maxLength={20} required aria-label="직무 이름" className={inCls} data-assist="grid" /> : x.label}</td>
                <td className="py-1 pr-1 text-xs text-[var(--muted)]">{uses.get(x.key)?.join(", ") || "배정 밖(기록만)"}</td>
                <td className="py-1 text-center">{canEdit ? <input type="checkbox" name={`on_${x.key}`} value="1" defaultChecked={x.on} aria-label={`${x.label} 켜기`} className="size-5" data-assist="grid" /> : x.on ? "✔" : "끔"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit && (
          <RevealRows filled={0} className="mt-1 space-y-1">
            {Array.from({ length: 10 }, (_, i) => (
              <input key={i} name={`add_${i + 1}`} maxLength={20} placeholder="＋ 직무 더하기(이름)" aria-label="새 직무 이름" className={inCls} data-assist="grid" />
            ))}
          </RevealRows>
        )}
        <p className="mt-1 text-xs text-[var(--muted)]">끈 직무는 표에서 빠지고 지난 평가는 이력에 남습니다. 어느 작업에 어느 직무를 볼지는 &apos;작업 배정&apos; 탭에서 고릅니다.</p>
      </div>
      <div>
        <h3 className="mb-1 text-sm font-semibold">단계 이름과 할 수 있는 일</h3>
        <table className="w-full text-sm">
          <tbody className="divide-y divide-[var(--line)]">
            {Object.entries(pb.levels).map(([n, l]) => (
              <tr key={n}>
                <td className="w-8 py-1 font-semibold">{n}</td>
                <td className="w-28 py-1 pr-1">{canEdit ? <input name={`lvl_${n}`} defaultValue={l.label} maxLength={12} aria-label={`${n}단계 이름`} className={inCls} data-assist="grid" /> : l.label}</td>
                <td className="py-1">{canEdit ? <input name={`can_${n}`} defaultValue={l.can} maxLength={60} aria-label={`${n}단계 할 수 있는 일`} className={inCls} data-assist="grid" /> : l.can}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3 className="mt-3 mb-1 text-sm font-semibold">쓰는 방법</h3>
        <div className="space-y-2 text-sm">
          <label className="flex flex-wrap items-center gap-2">
            <span className="w-52 text-[var(--muted)]">작업 보드 &apos;내가 할 수 있는 작업만&apos;</span>
            {canEdit ? (
              <select name="boardFilter" defaultValue={pb.boardFilter} className={`${inCls} w-auto`} data-assist="grid">
                {Object.entries(BOARD_FILTERS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            ) : (
              BOARD_FILTERS[pb.boardFilter]
            )}
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <span className="w-52 text-[var(--muted)]">관제 실적 알림(0 = 끔)</span>
            {canEdit ? <input name="rscAlertMin" type="number" min={0} max={999} defaultValue={pb.rscAlertMin} className={`${inCls} w-20`} data-assist="grid" /> : pb.rscAlertMin}
            <span className="text-xs text-[var(--muted)]">건 이상 해냈는데 단독 기준 미만이면 공장장에게</span>
          </label>
          <p className="text-xs text-[var(--muted)]">
            혼자 맡는 단계·지도자 단계·최종 검사자 단계는{" "}
            <Link href="/settings/people-basis?tab=numbers" className="text-[var(--accent)] hover:underline">
              숫자 기준
            </Link>{" "}
            탭에 있습니다.
          </p>
        </div>
      </div>
    </div>
  );
  return (
    <Card title="역량 직무·단계" help={{ kind: "panel", id: "set.pbSkills" }}>
      {canEdit ? (
        <AssistForm id="pb-skills" action={saveSkillBookAction} className="space-y-3">
          {body}
          <SubmitButton>역량 직무·단계 저장</SubmitButton>
        </AssistForm>
      ) : (
        body
      )}
      {canEdit && changed && <ResetForm which="skillBook" label="역량 직무·단계를 처음 값으로" />}
    </Card>
  );
}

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
              <SelectField key={p} help="pb.skill" name={`skill_${p}`} label={processLabel(p)} defaultValue={pb.processSkill[p]} options={skillOpts(pb)} />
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
                <dd>{sk ? skillLabel(pb, sk) : "역량 확인 안 함"}</dd>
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

/** 부서(대표 2026-12-20 작업시간 분석 '부서별'): 부서 이름·더하기·빼기, 직원마다 부서 */
async function DeptCard({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  const staff = await (await getDb())
    .select({ id: appUser.id, name: appUser.name, job: staffProfile.job })
    .from(appUser)
    .leftJoin(staffProfile, eq(staffProfile.userId, appUser.id))
    .where(eq(appUser.active, true))
    .orderBy(appUser.name);
  const label = (k: string | null) => pb.depts.find((d) => d.key === k)?.label ?? "부서 없음";
  const opts = [{ value: "auto", label: "저절로(종사 업무)" }, { value: "", label: "부서 없음" }, ...pb.depts.map((d) => ({ value: d.key, label: d.label }))];
  return (
    <Card title="부서" help={{ kind: "panel", id: "set.pbDepts" }}>
      {canEdit ? (
        <AssistForm id="pb-depts" action={saveDeptsAction} className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {pb.depts.map((d) => (
              <div key={d.key} className="flex items-end gap-2">
                <TextField help="pb.dept" name={`dept_${d.key}`} required defaultValue={d.label} />
                <CheckGroup help="pb.deptDrop" name={`drop_${d.key}`} options={[{ value: "1", label: "빼기" }]} />
              </div>
            ))}
            <TextField help="pb.deptAdd" name="add_1" />
            <TextField help="pb.deptAdd" name="add_2" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {staff.map((u) => (
              <SelectField key={u.id} help="pb.staffDept" name={`sd_${u.id}`} label={`${u.name}${u.job ? ` · ${u.job}` : ""} → ${label(deptOf(pb, u.id, u.job))}`} defaultValue={u.id in pb.staffDept ? pb.staffDept[u.id] : "auto"} options={opts} />
            ))}
          </div>
          <SubmitButton>부서 저장</SubmitButton>
        </AssistForm>
      ) : (
        <ul className="divide-y divide-[var(--line)] text-sm">
          {staff.map((u) => (
            <li key={u.id} className="py-1">
              {u.name} <span className="text-xs text-[var(--muted)]">{label(deptOf(pb, u.id, u.job))}</span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (!isDefaultPeople(pb, "depts") || Object.keys(pb.staffDept).length > 0) && <ResetForm which="depts" label="부서 목록을 처음 값으로" />}
    </Card>
  );
}

/**
 * 사업주 지정·분석용 월 인건비(대표 2026-12-23). 칸은 마지막 적용 한 줄만(같은 달=변경, 뒤 달=새 이력, 앞 달 막음).
 * 제목 줄 이력 아이콘(?oh=1)으로 지난 줄을 펼쳐 보고, 대표는 까다로운 조건으로 지난 줄을 고친다
 */
async function OwnerCard({ pb, canEdit, showHist, isOwnerRole }: { pb: PeopleBasis; canEdit: boolean; showHist: boolean; isOwnerRole: boolean }) {
  const staff = await (await getDb()).select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.active, true)).orderBy(appUser.name);
  const o = pb.owner;
  const who = staff.find((u) => u.id === o?.userId)?.name;
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  const pay = o?.pay ?? [];
  const last = pay.at(-1);
  const histLink = (
    <Link href={showHist ? "/settings/people-basis?tab=numbers" : "/settings/people-basis?tab=numbers&oh=1"} className="grid h-8 min-w-8 place-items-center rounded-md px-1.5 text-sm text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" title={showHist ? "이력 접기" : "지난 이력 보기"} aria-label="분석용 월 인건비 이력">
      🕘{pay.length > 1 ? ` ${pay.length}` : ""}
    </Link>
  );
  return (
    <div className="min-w-0">
      <Card title="사업주(대표)" help={{ kind: "panel", id: "set.pbOwner" }} actions={pay.length ? histLink : undefined}>
        {canEdit ? (
          <AssistForm id="pb-owner" action={saveOwnerAction} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <InlineSelect help="pb.owner" name="ownerId" defaultValue={o?.userId ?? ""} options={[{ value: "", label: "지정 안 함" }, ...staff.map((u) => ({ value: u.id, label: u.name }))]} />
            <InlineMonth help="pb.ownerFrom" name="from" label="적용 시작 달" defaultValue={last?.from ?? ""} min={last?.from} />
            <InlineAmount help="pb.ownerPay" name="amt" label="분석용 월 인건비" defaultValue={last?.amount} narrow />
            <SubmitButton small>저장</SubmitButton>
          </AssistForm>
        ) : (
          <p className="text-sm">
            {who ?? "지정 안 함"}
            {last ? ` · ${last.from}부터 분석용 월 ${won(last.amount)}` : ""}
          </p>
        )}
        {showHist && pay.length > 0 && (
          <ul className="mt-3 divide-y divide-[var(--line)] border-t border-[var(--line)] text-sm">
            {pay
              .map((p, i) => ({ p, i }))
              .reverse()
              .map(({ p, i }) => {
                const next = pay[i + 1];
                return (
                  <li key={p.from} className="py-1.5">
                    <div className="flex flex-wrap items-center gap-x-3">
                      <span className="tabular-nums">{p.from} ~ {next ? `${next.from} 전` : "지금"}</span>
                      <b className="tabular-nums">월 {won(p.amount)}</b>
                      {!next && <span className="text-xs text-[var(--muted)]">마지막 적용(위 칸에서 고침)</span>}
                    </div>
                    {next && isOwnerRole && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-[var(--accent)]">이 줄 고치기(대표·까닭·비밀번호)</summary>
                        <OwnerPastForm row={p} prev={pay[i - 1] ?? null} next={next} />
                      </details>
                    )}
                  </li>
                );
              })}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** 연장수당 없는 직원(임원, 대표 2026-12-21). 대표 12-23 "추천대로": 사업주는 급여에서 빠지고 관리·감독자는 근로계약서로 정하므로, 목록이 비면 칸을 감추고 계약서의 관리·감독자만 보여 준다 */
async function NoOtPayCard({ pb, canEdit }: { pb: PeopleBasis; canEdit: boolean }) {
  const db = await getDb();
  const staff = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.active, true)).orderBy(appUser.name);
  const picked = staff.filter((u) => pb.noOtPay.includes(u.id));
  const docs = await db
    .select({ u: staffDocument.userId, terms: staffDocument.terms })
    .from(staffDocument)
    .where(and(eq(staffDocument.kind, "contract"), eq(staffDocument.status, "signed")))
    .orderBy(desc(staffDocument.signedAt));
  const latest = new Map<string, unknown>();
  for (const r of docs) if (!latest.has(r.u)) latest.set(r.u, r.terms);
  const sups = staff.filter((u) => (latest.get(u.id) as { supervisor?: unknown } | undefined)?.supervisor);
  if (!pb.noOtPay.length)
    return (
      <div className="min-w-0">
        <Card title="관리·감독자(근로계약서)" help={{ kind: "panel", id: "set.pbNoOt" }}>
          <p className="text-sm">{sups.map((u) => u.name).join(", ") || "없음"}</p>
        </Card>
      </div>
    );
  return (
    <div className="min-w-0">
      <Card title="연장수당 없는 직원(임원)" help={{ kind: "panel", id: "set.pbNoOt" }}>
        {sups.length > 0 && <p className="mb-2 text-sm">근로계약서 관리·감독자: {sups.map((u) => u.name).join(", ")}</p>}
        {canEdit ? (
          <AssistForm id="pb-no-ot" action={saveNoOtPayAction} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <InlineChecks help="pb.noOtPay" name="noOt" label="고른 사람" options={staff.map((u) => ({ value: u.id, label: u.name }))} defaultChecked={pb.noOtPay} />
            <SubmitButton small>저장</SubmitButton>
          </AssistForm>
        ) : (
          <p className="text-sm">{picked.map((u) => u.name).join(", ") || "없음"}</p>
        )}
      </Card>
    </div>
  );
}

async function NumbersCard({ canEdit }: { canEdit: boolean }) {
  const p = await loadPolicy(await getDb());
  return (
    <div className="min-w-0">
      <Card title="인사 숫자 기준" help={{ kind: "panel", id: "set.pbNumbers" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">숫자 기준은 정책값에 있습니다(바꾸면 시행일·이력이 남음). {canEdit ? "✎를 누르면 정책값 화면에서 고칩니다." : "바꾸는 것은 대표가 합니다."}</p>
        <ul className="gap-x-8 text-sm lg:columns-2 2xl:columns-3">
          {NUMBER_KEYS.map((k) => {
            const d = DEFAULT_POLICY[k];
            return (
              <li key={k} className="flex break-inside-avoid items-center justify-between gap-2 border-b border-[var(--line)] py-0.5">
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
                    <Link href={`/settings/policies?key=${k}`} className="grid h-8 w-8 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]" aria-label={`${d.label} 고치기`} title="정책값에서 고치기">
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

function ViewCard({ pb }: { pb: PeopleBasis }) {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title={`근태 종류 ${Object.keys(LEAVE_KINDS).length}가지`} help={{ kind: "panel", id: "set.pbView" }}>
        <p className="text-sm">{Object.values(LEAVE_KINDS).map((k) => k.label).join(" · ")}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">연차 계산·급여·근로기준법과 묶여 있어 보기만 합니다. 연차 일수·경조휴가는 정책값에 있습니다.</p>
      </Card>
      <Card title="역량 단계" help={{ kind: "panel", id: "set.pbView" }}>
        <ul className="text-sm">
          {Object.entries(pb.levels).map(([n, l]) => (
            <li key={n}>
              {n}단계 {l.label} <span className="text-xs text-[var(--muted)]">— {l.can}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[var(--muted)]">
          역량 표(F-11-02)의 단계 이름입니다.{" "}
          <Link href="/settings/people-basis?tab=skills" className="text-[var(--accent)] hover:underline">
            역량 직무·단계
          </Link>{" "}
          탭에서 고칩니다.
        </p>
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
    <div className="min-w-0">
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
