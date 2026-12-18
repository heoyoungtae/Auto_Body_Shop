// 설정 › 작업·검사 기준(대표 2026-12-04 "모든 규칙은 설정에서", 2묶음).
// 공정별 자주 검사·사진·기준 메모, 최종 검사 항목(F-05-01), 입고 점검 목록(차체 특이 사항·장착 단말기)을 보고 고친다. 바꾼 이력과 되돌리기.
// 공정 이름·순서는 작업 지시서를 만드는 방식과 묶여 있어 보기만 한다. 세 묶음(공정 → 묶음, 묶음 이름)은 '공정 묶음' 탭에서 고친다(대표 2026-12-05).
import Link from "@/app/_link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { seoulDateTime } from "@/modules/platform/time";
import { WORKPLACE_KINDS } from "@/db/schema";
import { suggestWpKinds } from "@/modules/dashboard/floor-learn";
import { learnOpts, loadLearn, loadPlan } from "@/modules/dashboard/floor-store";
import { followOpts } from "@/modules/partner/rsc-follow-state";
import { LearnForm } from "../workplaces/learn-form";
import { WORKPLACE_KIND_LABEL } from "@/modules/platform/workplace-kinds";
import {
  DEFAULT_WORK_BASIS,
  DEFAULT_WP_KINDS,
  type InspectCfg,
  type WpKindMap,
} from "@/modules/repair/work-basis";
import {
  isDefaultWork,
  loadWorkBasis,
  PROCESS_KEYS,
  workBasisHistory,
} from "@/modules/repair/work-basis-store";
import { eq } from "drizzle-orm";
import { workOrder } from "@/db/schema";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { droppedReport, loadPartsTask, matchReport, missingRuleCells } from "@/modules/repair/parts-task-store";
import { backupCount, convertState } from "@/modules/repair/parts-convert";
import { PartsTaskCard } from "./parts-task-card";
import { RecalcCard } from "./recalc-card";
import { recalcState } from "@/modules/repair/cell-recalc";
import { MatchCard } from "./dropped-card";
import { NoRepairCard } from "./no-repair-card";
import { loadNoRepairConfig } from "@/modules/repair/no-repair";
import { loadPartsOutConfig } from "@/modules/repair/parts-out";
import {
  GROUP_PROCESSES,
  groupLabel,
  groupOf,
  processLabel,
  RETIRED_PROCESSES,
  type GroupCfg,
} from "@/modules/repair/work-rules";
import { AssistForm } from "../../_assist";
import {
  CheckGroup,
  MiniSelect,
  RadioRow,
  TextAreaField,
  TextField,
} from "../../_input";
import { HelpButton } from "../../_help-drawer";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import {
  Badge,
  buttonClass,
  Card,
  ErrorBox,
  Notice,
  PageTitle,
} from "../../_ui";
import {
  inspectRowAction,
  resetWorkAction,
  revertWorkAction,
  saveGroupsAction,
  saveInspectAction,
  saveIntakeAction,
  saveProcAction,
  saveWpKindsAction,
} from "./actions";

/** 없앤 공정(연마)은 설정 화면에 보이지 않는다(대표 2026-12-05) */
const LIVE_PROCS = PROCESS_KEYS.filter((p) => !RETIRED_PROCESSES.includes(p));

const TABS = [
  { k: "", label: "공정 자주 검사" },
  { k: "parts", label: "파츠×작업" },
  { k: "groups", label: "공정 묶음" },
  { k: "wpkinds", label: "공정별 작업장" },
  { k: "inspect", label: "최종 검사 항목" },
  { k: "intake", label: "입고 점검 목록" },
  { k: "norepair", label: "수리 없이·부품대기 출고" },
  { k: "history", label: "바꾼 이력" },
] as const;

export default async function WorkBasisPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    k?: string;
    error?: string;
    notice?: string;
  }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const wb = await loadWorkBasis(db);
  const tab = TABS.some((t) => t.k === q.tab) ? (q.tab as string) : "";
  return (
    <>
      <PageTitle
        help="settings.workBasis"
        std="STD-04·05"
        sub={`공정을 끝낼 때 확인하는 자주 검사, 공정 묶음, 공정별 작업장, 최종 검사 항목, 입고 점검 목록을 보고 고칩니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}
      >
        작업·검사 기준
      </PageTitle>
      <nav
        className="no-print mb-4 flex flex-wrap gap-1.5"
        aria-label="작업·검사 기준 탭"
      >
        {TABS.map((t) => (
          <Link
            key={t.k}
            href={
              t.k ? `/settings/work-basis?tab=${t.k}` : "/settings/work-basis"
            }
            className={buttonClass(t.k === tab ? "primary" : "secondary")}
            aria-current={t.k === tab ? "page" : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {tab === "" && (
        <ProcCards
          procs={wb.procs}
          groups={wb.groups}
          canEdit={canEdit}
          changed={!isDefaultWork(wb, "procs")}
        />
      )}
      {tab === "parts" && <PartsTab db={db} canEdit={canEdit} />}
      {tab === "groups" && (
        <GroupsCard
          groups={wb.groups}
          canEdit={canEdit}
          changed={!isDefaultWork(wb, "groups")}
          kinds={wb.wpKinds}
        />
      )}
      {tab === "wpkinds" && (
        <div className="space-y-4">
          <WpKindsCard
            kinds={wb.wpKinds}
            canEdit={canEdit}
            changed={!isDefaultWork(wb, "wpKinds")}
          />
          <WpLearnCard kinds={wb.wpKinds} canEdit={canEdit} />
        </div>
      )}
      {tab === "inspect" && (
        <InspectCards
          items={wb.inspect}
          canEdit={canEdit}
          edit={q.k}
          changed={!isDefaultWork(wb, "inspect")}
        />
      )}
      {tab === "intake" && (
        <IntakeCard
          bodyNotes={wb.bodyNotes}
          devices={wb.devices}
          canEdit={canEdit}
          changed={
            !isDefaultWork(wb, "bodyNotes") || !isDefaultWork(wb, "devices")
          }
        />
      )}
      {tab === "norepair" && <NoRepairCard cfg={await loadNoRepairConfig(db)} pout={await loadPartsOutConfig(db)} canEdit={can(user, "diag.confirm")} />}
      {tab === "history" && <HistoryCard canEdit={canEdit} />}
    </>
  );
}

function ResetForm({
  which,
  label,
}: {
  which: "procs" | "inspect" | "intake" | "groups" | "wpKinds";
  label: string;
}) {
  return (
    <form action={resetWorkAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

/** 공정별 작업장 종류(작업장 자동 배정). 공정마다 1~3순위 종류, 앞 순위 종류의 작업장이 하나라도 있으면 그 종류에서 고른다 */
function WpKindsCard({
  kinds,
  canEdit,
  changed,
}: {
  kinds: WpKindMap;
  canEdit: boolean;
  changed: boolean;
}) {
  const opts = WORKPLACE_KINDS.map((k) => ({
    value: k,
    label: WORKPLACE_KIND_LABEL[k],
  }));
  const lab = (ks: readonly string[]) =>
    ks.length
      ? ks
          .map(
            (k) => WORKPLACE_KIND_LABEL[k as keyof typeof WORKPLACE_KIND_LABEL],
          )
          .join(" → ")
      : "작업장 두지 않음";
  const rows = LIVE_PROCS.map((p) => (
    <tr key={p}>
      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
        {processLabel(p)}
      </td>
      {canEdit ? (
        [0, 1, 2].map((i) => (
          <td key={i} className="py-1.5 pr-2">
            <MiniSelect
              help="wb.wpKind"
              name={`k_${p}_${i}`}
              defaultValue={kinds[p][i] ?? ""}
              placeholder="없음"
              options={opts}
            />
          </td>
        ))
      ) : (
        <td className="py-1.5 pr-3">{lab(kinds[p])}</td>
      )}
      {canEdit && DEFAULT_WP_KINDS[p].join() !== kinds[p].join() && (
        <td className="py-1.5 text-xs text-[var(--muted)]">
          처음 값: {lab(DEFAULT_WP_KINDS[p])}
        </td>
      )}
    </tr>
  ));
  return (
    <Card
      title="공정별 작업장"
      help={{ kind: "panel", id: "set.wbWpKinds" }}
      actions={
        changed ? (
          <span className="text-xs text-[var(--muted)]">처음 값에서 바꿈</span>
        ) : undefined
      }
    >
      <p className="mb-2 text-sm text-[var(--muted)]">
        작업 지시서를 만들거나 공정을 시작할 때 작업장이 저절로 정해지는
        기준입니다. 1순위 종류의 작업장이 하나라도 있으면 그 가운데서, 없으면
        2순위·3순위 종류에서 고릅니다. 같은 종류가 여럿이면 앞 공정과 같은 곳,
        아니면 지금 덜 붐비는 곳입니다. 작업장 목록과 종류는{" "}
        <Link
          href="/settings/workplaces"
          className="text-[var(--accent)] hover:underline"
        >
          설정 › 작업장
        </Link>
        에서 고칩니다.
      </p>
      {canEdit ? (
        <AssistForm
          id="wb-wpkinds"
          action={saveWpKindsAction}
          className="space-y-3"
        >
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">공정</th>
                  <th className="py-1.5 pr-2 font-medium">1순위</th>
                  <th className="py-1.5 pr-2 font-medium">2순위</th>
                  <th className="py-1.5 pr-2 font-medium">3순위</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">{rows}</tbody>
            </table>
          </div>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        <table className="text-sm">
          <tbody className="divide-y divide-[var(--line)]">{rows}</tbody>
        </table>
      )}
      {canEdit && changed && (
        <ResetForm which="wpKinds" label="공정별 작업장을 처음 값으로" />
      )}
    </Card>
  );
}

/** 관제 지난 기록 추천(대표 2026-12-05 '추천안으로 만들기'): 관제 작업을 한 방의 종류로 공정별 작업장을 추천, 확인 뒤 저장 */
async function WpLearnCard({
  kinds,
  canEdit,
}: {
  kinds: WpKindMap;
  canEdit: boolean;
}) {
  const db = await getDb();
  const [{ plan }, learn, follow, lo] = await Promise.all([
    loadPlan(db),
    loadLearn(db),
    followOpts(db),
    learnOpts(db),
  ]);
  const sug = suggestWpKinds(kinds, follow.map, plan, learn, lo);
  const lab = (ks: readonly string[]) =>
    ks.length
      ? ks
          .map(
            (k) => WORKPLACE_KIND_LABEL[k as keyof typeof WORKPLACE_KIND_LABEL],
          )
          .join(" → ")
      : "없음";
  const diff = PROCESS_KEYS.filter(
    (p) => sug.kinds[p] && sug.kinds[p].join() !== kinds[p].join(),
  );
  return (
    <Card
      title="관제 기록으로 맞추기"
      help={{ kind: "panel", id: "set.wbWpLearn" }}
    >
      {canEdit && (
        <LearnForm back="/settings/work-basis?tab=wpkinds" learn={learn} />
      )}
      {!learn ? (
        <p className="text-sm text-[var(--muted)]">
          관제 지난 기록을 아직 읽지 않았습니다.
        </p>
      ) : !diff.length ? (
        <p className="text-sm text-[var(--muted)]">
          관제 기록과 지금 기준이 같습니다(또는 방 종류를 정할 만큼 기록이
          없습니다). 방 이름이 배치도 구역과 맞는지 설정 › 배치도에서
          확인하세요.
        </p>
      ) : (
        <>
          <table className="text-sm">
            <tbody className="divide-y divide-[var(--line)]">
              {diff.map((p) => (
                <tr key={p}>
                  <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                    {processLabel(p)}
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap text-[var(--muted)]">
                    {lab(kinds[p])}
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    → {lab(sug.kinds[p])}
                  </td>
                  <td className="py-1.5 text-xs text-[var(--muted)]">
                    {sug.why[p]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && (
            <form action={saveWpKindsAction} className="mt-2">
              {PROCESS_KEYS.flatMap((p) =>
                (sug.kinds[p] ?? kinds[p]).map((k, i) => (
                  <input
                    key={`${p}${i}`}
                    type="hidden"
                    name={`k_${p}_${i}`}
                    value={k}
                  />
                )),
              )}
              <SubmitButton>추천대로 저장</SubmitButton>
            </form>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * 공정 묶음(간소화 '공정 3묶음'): 한 표에 공정 × 묶음(고르기), 머리줄에 묶음 이름, 옆에 그 공정이 가는 작업장 종류(보기).
 * 대표 2026-12-05 "화면이 지저분하다 보기좋게 정돈하라". 재작업은 늘 따로 한 묶음이라 마지막 줄에 보기만.
 */
function GroupsCard({
  groups,
  canEdit,
  changed,
  kinds,
}: {
  groups: GroupCfg[];
  canEdit: boolean;
  changed: boolean;
  kinds: WpKindMap;
}) {
  const main = groups.filter((g) => g.key !== "rework");
  const rework = groups.find((g) => g.key === "rework");
  const procs = GROUP_PROCESSES.filter((p) => p !== "rework");
  const wp = (p: keyof WpKindMap) =>
    kinds[p].length
      ? kinds[p].map((k) => WORKPLACE_KIND_LABEL[k]).join("→")
      : "—";
  const th = "px-2 py-1.5 text-center font-medium";
  const table = (
    <div className="overflow-x-auto">
      <table className="text-sm">
        <thead>
          <tr className="border-b border-[var(--line)] text-xs text-[var(--muted)]">
            <th className="py-1.5 pr-3 text-left font-medium">
              <span className="inline-flex items-center gap-1">
                공정 → 묶음
                <HelpButton
                  topic={{ kind: "field", id: "wb.groupOf" }}
                  name="들어갈 묶음"
                />
              </span>
            </th>
            {main.map((g, i) => (
              <th key={g.key} className={th}>
                {canEdit ? (
                  <span className="inline-flex items-center gap-1">
                    {i + 1}.
                    <input
                      data-assist="grid"
                      name={`label_${g.key}`}
                      defaultValue={g.label}
                      maxLength={20}
                      aria-label={`${i + 1}번 묶음 이름`}
                      className="h-8 w-24 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-center text-sm font-semibold text-[var(--fg)]"
                    />
                  </span>
                ) : (
                  <span className="text-[var(--fg)]">
                    {i + 1}. {g.label}
                  </span>
                )}
              </th>
            ))}
            <th className="py-1.5 pl-3 text-left font-medium">
              <Link
                href="/settings/work-basis?tab=wpkinds"
                className="hover:underline"
              >
                작업장
              </Link>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {procs.map((p) => {
            const cur = groupOf(p, groups);
            return (
              <tr key={p}>
                <td className="py-1 pr-3 whitespace-nowrap">
                  {processLabel(p)}
                </td>
                {main.map((g) => (
                  <td key={g.key} className="px-2 py-1 text-center">
                    {canEdit ? (
                      <input
                        data-assist="grid"
                        type="radio"
                        name={`g_${p}`}
                        value={g.key}
                        defaultChecked={cur === g.key}
                        aria-label={`${processLabel(p)} → ${g.label}`}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    ) : cur === g.key ? (
                      "●"
                    ) : (
                      ""
                    )}
                  </td>
                ))}
                <td className="py-1 pl-3 text-xs whitespace-nowrap text-[var(--muted)]">
                  {wp(p)}
                </td>
              </tr>
            );
          })}
          <tr className="text-[var(--muted)]">
            <td className="py-1 pr-3 whitespace-nowrap">
              {processLabel("rework")}
            </td>
            <td colSpan={main.length} className="px-2 py-1 text-center text-xs">
              늘 따로 &lsquo;{rework?.label ?? "재작업"}&rsquo; 묶음(검사 불합격
              고침)
            </td>
            <td className="py-1 pl-3 text-xs whitespace-nowrap">
              {wp("rework")}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
  return (
    <Card
      title="공정 묶음"
      help={{ kind: "panel", id: "set.wbGroups" }}
      actions={
        changed ? (
          <span className="text-xs text-[var(--muted)]">처음 값에서 바꿈</span>
        ) : undefined
      }
    >
      {canEdit ? (
        <AssistForm
          id="wb-groups"
          action={saveGroupsAction}
          className="space-y-2"
        >
          {table}
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton>저장</SubmitButton>
            <span className="text-xs text-[var(--muted)]">
              공정 {GROUP_PROCESSES.length}개(재작업 포함) · 묶음 이름은 머리줄
              칸에서 고칩니다
            </span>
          </div>
        </AssistForm>
      ) : (
        table
      )}
      {canEdit && changed && (
        <ResetForm which="groups" label="공정 묶음을 처음 값으로" />
      )}
    </Card>
  );
}

function ProcCards({
  procs,
  groups,
  canEdit,
  changed,
}: {
  procs: Awaited<ReturnType<typeof loadWorkBasis>>["procs"];
  groups: GroupCfg[];
  canEdit: boolean;
  changed: boolean;
}) {
  return (
    <>
      <p className="mb-3 text-sm text-[var(--muted)]">
        공정 이름·차례는 작업 지시서를 만드는 방식과 묶여 있어 보기만
        합니다(묶음은 &lsquo;공정 묶음&rsquo; 탭). 공정마다 끝낼 때 확인하는
        자주 검사(한 줄에 하나), 사진이 꼭 있어야 하는지, 작업 화면에 보이는
        기준 메모를 고칩니다.
      </p>
      <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {LIVE_PROCS.map((p) => {
          const c = procs[p];
          const def = DEFAULT_WORK_BASIS.procs[p];
          const diff = JSON.stringify(c) !== JSON.stringify(def);
          return (
            <Card
              key={p}
              id={`proc-${p}`}
              title={processLabel(p)}
              help={{ kind: "panel", id: "set.wbProc" }}
              actions={
                <span className="text-xs text-[var(--muted)]">
                  {groupLabel(groupOf(p, groups), groups)} 묶음
                  {diff ? " · 처음 값에서 바꿈" : ""}
                </span>
              }
            >
              {canEdit ? (
                <AssistForm
                  id={`wb-proc-${p}`}
                  action={saveProcAction}
                  className="space-y-2"
                >
                  <input type="hidden" name="process" value={p} />
                  <TextAreaField
                    help="wb.checks"
                    name="checks"
                    rows={Math.max(3, c.checks.length + 1)}
                    defaultValue={c.checks.join("\n")}
                  />
                  <RadioRow
                    help="wb.photo"
                    name="photo"
                    defaultValue={c.photo ? "1" : "0"}
                    options={[
                      { value: "1", label: "1장 이상 필수" },
                      { value: "0", label: "선택" },
                    ]}
                  />
                  <TextField help="wb.std" name="std" defaultValue={c.std} />
                  <SubmitButton>저장</SubmitButton>
                </AssistForm>
              ) : (
                <div className="space-y-1 text-sm">
                  <ul className="list-disc pl-5">
                    {c.checks.length ? (
                      c.checks.map((x) => <li key={x}>{x}</li>)
                    ) : (
                      <li className="text-[var(--muted)]">자주 검사 없음</li>
                    )}
                  </ul>
                  <p className="text-[var(--muted)]">
                    사진 {c.photo ? "1장 이상 필수" : "선택"}
                    {c.std ? ` · ${c.std}` : ""}
                  </p>
                </div>
              )}
            </Card>
          );
        })}
      </div>
      {canEdit && changed && (
        <ResetForm which="procs" label="공정 자주 검사를 모두 처음 값으로" />
      )}
    </>
  );
}

function InspectCards({
  items,
  canEdit,
  edit,
  changed,
}: {
  items: InspectCfg[];
  canEdit: boolean;
  edit?: string;
  changed: boolean;
}) {
  const sel = items.find((i) => i.key === edit);
  const title = `최종 검사 항목 ${items.filter((i) => i.on).length}/${items.length}`;
  const procOpts = LIVE_PROCS.filter((p) => p !== "rework").map((p) => ({
    value: p,
    label: processLabel(p),
  }));
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <Card title={title} help={{ kind: "panel", id: "set.wbInspect" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">
          최종 검사(F-05-01) 화면에 이 차례로 나옵니다. &lsquo;이 공정 있을
          때만&rsquo;이 있으면 그 공정이 있었던 수리에서만 묻습니다. 처음부터
          있던 항목은 지우지 않고 끕니다(간극·도막 측정값과 사진 장수가 묶여
          있음).
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                <th className="py-1.5 pr-2 font-medium">묶음</th>
                <th className="py-1.5 pr-2 font-medium">항목 · 합격 기준</th>
                <th className="py-1.5 pr-2 font-medium">이 공정 있을 때만</th>
                {!canEdit && <th className="py-1.5 pr-2 font-medium">지금</th>}
                {canEdit && <th className="py-1.5 font-medium">바꾸기</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {items.map((i, n) => (
                <tr
                  key={i.key}
                  className={`align-top ${i.on ? "" : "opacity-60"} ${i.key === edit ? "bg-[var(--accent-soft)]" : ""}`}
                >
                  <td className="py-1.5 pr-2 whitespace-nowrap text-[var(--muted)]">
                    {i.group}
                  </td>
                  <td className="py-1.5 pr-2">
                    {i.label}
                    {i.safety && (
                      <span className="ml-1 text-xs text-[var(--warn)]">
                        안전
                      </span>
                    )}
                    <div className="text-xs text-[var(--muted)]">
                      {[i.method, i.pass].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="py-1.5 pr-2 text-xs">
                    {i.need.length ? i.need.map(processLabel).join("·") : "늘"}
                  </td>
                  {!canEdit && (
                    <td className="py-1.5 pr-2 whitespace-nowrap">
                      <Badge tone={i.on ? "ok" : "neutral"}>
                        {i.on ? "켜짐" : "꺼짐"}
                      </Badge>
                    </td>
                  )}
                  {canEdit && (
                    <td className="py-1.5 whitespace-nowrap">
                      <form
                        action={inspectRowAction}
                        className="flex flex-nowrap items-center gap-1"
                      >
                        <input type="hidden" name="key" value={i.key} />
                        <button
                          name="intent"
                          value="up"
                          disabled={n === 0}
                          className={buttonClass("secondary")}
                          aria-label="위로"
                          title="위로"
                        >
                          ▲
                        </button>
                        <button
                          name="intent"
                          value="down"
                          disabled={n === items.length - 1}
                          className={buttonClass("secondary")}
                          aria-label="아래로"
                          title="아래로"
                        >
                          ▼
                        </button>
                        <Link
                          href={`/settings/work-basis?tab=inspect&k=${i.key}`}
                          className={buttonClass("secondary")}
                          aria-label="고치기"
                          title="고치기"
                        >
                          ✎
                        </Link>
                        <button
                          name="intent"
                          value="toggle"
                          className={`${buttonClass("secondary")} ${i.on ? "text-[var(--ok)]" : ""}`}
                          title={i.on ? "켜짐 — 누르면 끔" : "꺼짐 — 누르면 켬"}
                        >
                          {i.on ? "켜짐" : "꺼짐"}
                        </button>
                        {!i.builtin && (
                          <button
                            name="intent"
                            value="remove"
                            className={buttonClass("secondary")}
                            aria-label="지우기"
                            title="지우기"
                          >
                            ✕
                          </button>
                        )}
                      </form>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && changed && (
          <ResetForm which="inspect" label="최종 검사 항목을 처음 값으로" />
        )}
      </Card>
      {canEdit && (
        <div className="xl:sticky xl:top-20">
          <Card
            title={sel ? `고치기: ${sel.label}` : "검사 항목 더하기"}
            help={{ kind: "panel", id: "set.wbInspectEdit" }}
          >
            <AssistForm
              key={sel?.key ?? "new"}
              id={`wb-insp-${sel?.key ?? "new"}`}
              action={saveInspectAction}
              className="space-y-2"
            >
              {sel && <input type="hidden" name="key" value={sel.key} />}
              <TextField
                help="wb.group"
                name="group"
                defaultValue={sel?.group ?? ""}
                suggestions={[...new Set(items.map((i) => i.group))].map(
                  (value) => ({ value }),
                )}
              />
              <TextField
                help="wb.label"
                name="label"
                required
                defaultValue={sel?.label ?? ""}
              />
              <TextField
                help="wb.method"
                name="method"
                defaultValue={sel?.method ?? ""}
              />
              <TextField
                help="wb.pass"
                name="pass"
                defaultValue={sel?.pass ?? ""}
              />
              <CheckGroup
                help="wb.need"
                name="need"
                options={procOpts}
                defaultChecked={sel?.need ?? []}
              />
              <div className="flex flex-wrap gap-2">
                <SubmitButton>{sel ? "고친 것 저장" : "더하기"}</SubmitButton>
                {sel && (
                  <Link
                    href="/settings/work-basis?tab=inspect"
                    className={buttonClass("secondary")}
                  >
                    고치지 않고 새로 더하기
                  </Link>
                )}
              </div>
            </AssistForm>
          </Card>
        </div>
      )}
    </div>
  );
}

function IntakeCard({
  bodyNotes,
  devices,
  canEdit,
  changed,
}: {
  bodyNotes: string[];
  devices: string[];
  canEdit: boolean;
  changed: boolean;
}) {
  return (
    <div className="max-w-2xl">
      <Card title="입고 점검 목록" help={{ kind: "panel", id: "set.wbIntake" }}>
        {canEdit ? (
          <AssistForm
            id="wb-intake"
            action={saveIntakeAction}
            className="space-y-2"
          >
            <TextAreaField
              help="wb.bodyNotes"
              name="bodyNotes"
              rows={Math.max(4, bodyNotes.length + 1)}
              defaultValue={bodyNotes.join("\n")}
            />
            <TextAreaField
              help="wb.devices"
              name="devices"
              rows={Math.max(4, devices.length + 1)}
              defaultValue={devices.join("\n")}
            />
            <SubmitButton>입고 점검 목록 저장</SubmitButton>
          </AssistForm>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-[var(--muted)]">차체 특이 사항</dt>
            <dd>{bodyNotes.join(", ") || "—"}</dd>
            <dt className="text-[var(--muted)]">장착 단말기</dt>
            <dd>{devices.join(", ") || "—"}</dd>
          </dl>
        )}
        <p className="mt-2 text-xs text-[var(--muted)]">
          수리 건 입고 점검의 체크 목록입니다. 목록에서 빼도 이미 체크해 저장한
          수리 건의 값은 그대로 남습니다.
        </p>
        {canEdit && changed && (
          <ResetForm which="intake" label="입고 점검 목록을 처음 값으로" />
        )}
      </Card>
    </div>
  );
}

async function HistoryCard({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const hs = await workBasisHistory(db);
  const ids = [...new Set(hs.map((h) => h.by))];
  const names = new Map(
    (ids.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, ids))
      : []
    ).map((u) => [u.id, u.name]),
  );
  return (
    <div className="max-w-3xl">
      <Card
        title="작업·검사 기준 바꾼 이력"
        help={{ kind: "panel", id: "set.wbHistory" }}
      >
        {hs.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {hs.map((h) => (
              <li
                key={h.at}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5"
              >
                <span>
                  <span className="text-[var(--muted)] tabular-nums">
                    {seoulDateTime(h.at)}
                  </span>{" "}
                  {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertWorkAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">
                      이 바꿈 되돌리기
                    </SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">
            아직 바꾼 적이 없습니다(처음 값 그대로).
          </p>
        )}
      </Card>
    </div>
  );
}

async function PartsTab({
  db,
  canEdit,
}: {
  db: Awaited<ReturnType<typeof getDb>>;
  canEdit: boolean;
}) {
  const [cfg, pol, conv, backups, left] = await Promise.all([
    loadPartsTask(db),
    loadPolicy(db, seoulDate(new Date())),
    convertState(db),
    backupCount(db),
    db
      .select({ id: workOrder.id })
      .from(workOrder)
      .where(eq(workOrder.mode, "steps"))
      .then((r) => r.length),
  ]);
  const [dropped, match, missing, recalc] = await Promise.all([droppedReport(db), matchReport(db), missingRuleCells(db), recalcState(db)]);
  return (
    <div className="space-y-4">
      <PartsTaskCard
        cfg={cfg}
        canEdit={canEdit}
        on={pol["simple.parts_task"] === 1}
        conv={conv}
        backups={backups}
        left={left}
      />
      <RecalcCard s={recalc} canEdit={canEdit} />
      <MatchCard m={match} d={dropped} missing={missing} canEdit={canEdit} />
    </div>
  );
}
