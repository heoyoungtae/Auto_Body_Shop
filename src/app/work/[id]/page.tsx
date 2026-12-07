import { damageTags, lineLabeler } from "@/modules/repair/item-link";
import { STAT_LABEL, type CellStat } from "@/modules/repair/parts-task";
import { itemLinkOf } from "@/modules/repair/item-link-store";
import { ItemLinkCard } from "../../repairs/item-link-card";
import { can } from "@/modules/auth/permissions";
import { PrintLink } from "../../_print-link";
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { getWorkOrder, groupMode, photoPerGroup } from "@/modules/repair/work";
import {
  followsRo,
  followMissing,
  followOpts,
  followState,
  techbayRoIds,
} from "@/modules/partner/rsc-follow-state";
import { rscNameOf } from "@/modules/partner/rsc-follow-rules";
import { loadWorkBasis } from "@/modules/repair/work-basis-store";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { processEquipmentWarnings } from "@/modules/equipment/service";
import { fmtMinutes } from "@/modules/repair/labor";
import {
  WO_STATUS_LABEL,
  checkValue,
  damageProgress,
  groupSteps,
  isProcess,
  processLabel,
} from "@/modules/repair/work-rules";
import { CAR_TASKS, PART_TASKS, subProcs } from "@/modules/repair/parts-task";
import { listDamage } from "@/modules/repair/service";
import { carOf } from "@/modules/repair/body-map";
import { CarMap } from "../../repairs/car-map";
import {
  progressFills,
  progressPins,
  ProgressLegend,
} from "../../repairs/damage-map";
import { AssistForm } from "../../_assist";
import {
  CellPick,
  CheckGroup,
  DateField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import {
  Badge,
  buttonClass,
  Card,
  ErrorBox,
  Notice,
  PageTitle,
  fmtTime,
} from "../../_ui";
import {
  removeStepPhotoAction,
  rscFollowNowAction,
  uploadStepPhotoAction,
  workAction,
} from "../actions";
import { PhotoStrip } from "../../photo-strip";
import { type Levels } from "@/modules/staff/rules";
import { levelLabel, skillLabel, skillOf, type PeopleBasis } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { sideText } from "@/modules/repair/side-words";

/** 고르기 목록에 그 공정 직무의 역량 단계를 붙인다 */
function lvText(levels: Levels, process: string, pb: PeopleBasis) {
  const sk = skillOf(pb, process);
  if (!sk) return "";
  const lv = levels[sk];
  return `— ${skillLabel(pb, sk)} ${lv ? `${lv}단계 ${levelLabel(pb, lv)}` : "평가 없음"}`;
}

function Hidden({
  woId,
  stepId,
  intent,
}: {
  woId: string;
  stepId?: string;
  intent: string;
}) {
  return (
    <>
      <input type="hidden" name="woId" value={woId} />
      {stepId && <input type="hidden" name="stepId" value={stepId} />}
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

/** 공정별로 더 적는 것: 판금=용접 방식(필수). 조색 배합·건조 조건은 선택이라 한 묶음으로 접어 둔다(대표 2026-12-02) */
/** colorCode = 차량 정보의 색상 코드(테크베이 외장에서 들어온 값 포함). 컬러 코드 칸에 미리 채운다(대표 결정 2026-12-04) */
function DetailFields({
  processes,
  colorCode,
}: {
  processes: string[];
  colorCode?: string | null;
}) {
  const color = processes.includes("color");
  const dry = processes.includes("dry");
  return (
    <>
      {processes.includes("sheet") && (
        <TextField
          help="work.weld"
          name="weld"
          required
          suggestions={[
            { value: "없음" },
            { value: "스폿" },
            { value: "MIG" },
            { value: "MIG 브레이징" },
          ]}
        />
      )}
      {(color || dry) && (
        <details className="rounded-md border border-[var(--line)] p-2">
          <summary className="cursor-pointer text-sm text-[var(--accent)]">
            {[
              color && "조색 배합(컬러 코드·도료 회사·배합 번호·로트)",
              dry && "건조 조건(온도·시간)",
            ]
              .filter(Boolean)
              .join(" · ")}{" "}
            적기 · 선택
          </summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {color && (
              <>
                <TextField
                  help="work.colorCode"
                  name="colorCode"
                  defaultValue={colorCode ?? undefined}
                  from={colorCode ? "차량 정보" : undefined}
                />
                <TextField help="work.paintMaker" name="paintMaker" />
                <TextField help="work.mixNo" name="mixNo" />
                <TextField help="work.lot" name="lot" />
              </>
            )}
            {dry && (
              <>
                <NumberField
                  help="work.tempC"
                  name="tempC"
                  unit="℃"
                  min={0}
                  max={150}
                />
                <NumberField
                  help="work.minutes"
                  name="minutes"
                  unit="분"
                  min={1}
                  max={1440}
                />
              </>
            )}
          </div>
        </details>
      )}
    </>
  );
}

const DETAIL_LABEL: Record<string, string> = {
  colorCode: "컬러 코드",
  paintMaker: "도료 회사",
  mixNo: "배합 번호",
  lot: "로트",
  tempC: "온도(℃)",
  minutes: "시간(분)",
  weld: "용접 방식",
};

export default async function WorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const [{ id }, { error, notice }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const db = await getDb();
  const { procs, groups: stepGroups } = await loadWorkBasis(db);
  const pb = await loadPeopleBasis(db);
  const w = await getWorkOrder(db, id);
  const checkAll =
    (await loadPolicy(db, seoulDate()))["simple.check_all"] === 1;
  // 간소화 '공정 3묶음'(simple.step_groups)·'공정 사진 묶음 단위로 받기'(simple.photo_per_group, 보험 건 제외)
  // 파츠×작업 지시서(대표 2026-12-05)는 만들 때 방식 그대로. 예전 지시서는 3묶음·공정마다(백업 방식)
  const parts = w.mode === "parts";
  const grouped = !parts && (await groupMode(db));
  // 묶음 단위 사진이면 묶음 최소 장수(정책값 work.group_min_photos, 처음 0=선택), 아니면 false
  const minGroup = grouped || parts ? await photoPerGroup(db, w.ro.id) : false;
  const perGroup = minGroup !== false;
  const boss = can(user, "work.assign");
  const open = w.status !== "done";
  const v = w.vehicle;
  // 시작 전에 보여 줄 설비 경고(STD-08 5.4)
  const damages = await listDamage(db, w.ro.id);
  // 작업항목 번호(②-1)를 견적 줄 이름 앞에(대표 2026-12-06 번호 사슬)
  const noOf = lineLabeler(damages);
  const lineName = (lid: string) => {
    const l = w.lines.find((x) => x.id === lid);
    return l ? `${noOf(l)} ${sideText(l.name)}` : "";
  };
  const prog = damageProgress(
    damages.map((d) => d.id),
    w.lines,
    w.steps,
  );
  // 테크베이 관제 차(대표 2026-12-05): 관제 작업 이름을 우리 공정 옆에, 관제 따라가기 상태와 '관제에서 지금 읽기'
  const isTb = (await techbayRoIds(db, [w.ro.id])).has(w.ro.id);
  const fo = isTb ? await followOpts(db) : null;
  const fst = isTb ? await followState(db) : null;
  // 관제에서 오래 못 찾은 차는 그 차만 우리 앱 방식(대표 2026-12-07)
  const follows = isTb && (await followsRo(db, w.ro.id));
  const miss = isTb ? (await followMissing(db))[w.ro.id] : undefined;
  const rn = (p: string) => (fo ? rscNameOf(p, fo.map) : "");
  // 요청 항목 진행표(접어 둠)·파츠 이름표의 요N·②-1(대표 2026-12-06). '작업 안 끝남'은 출고 때만
  const linkAll = isTb ? await itemLinkOf(db, w.ro.id) : null;
  const link = linkAll && { ...linkAll, issues: ["ready", "delivered"].includes(w.ro.status) ? linkAll.issues : linkAll.issues.filter((i) => i.at !== "release") };
  const tags = damageTags(damages, isTb);
  const eqWarn = new Map(
    await Promise.all(
      [
        ...new Set(w.steps.filter((s) => !s.startedAt).map((s) => s.process)),
      ].map(async (p) => [p, await processEquipmentWarnings(db, p)] as const),
    ),
  );

  return (
    <div>
      <PageTitle
        help="work.order"
        std="F-04-01 작업 지시서"
        sub={
          <>
            <Link
              href={`/repairs/${w.ro.id}/estimate/${w.estimate.id}`}
              className="text-[var(--accent)]"
            >
              승인 견적 {w.estimate.docNo}
            </Link>
            의 승인 항목에서 불러옴 ·{" "}
            <Link href={`/repairs/${w.ro.id}`} className="text-[var(--accent)]">
              수리 건 {w.ro.docNo}
            </Link>
          </>
        }
        actions={
          <>
            <Badge
              tone={
                w.status === "done"
                  ? "ok"
                  : w.status === "working"
                    ? "accent"
                    : "warn"
              }
            >
              {WO_STATUS_LABEL[w.status]}
            </Badge>
            <PrintLink
              href={`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker`}
              variant="secondary"
              title="차에 붙여 둘 작업자용 한 장(금액 없음)"
            >
              작업자용 인쇄
            </PrintLink>
            <PrintLink
              href={`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker/parts`}
              variant="secondary"
              title="파츠×작업 표로 뽑는 작업자용 한 장(금액 없음)"
            >
              작업별 인쇄
            </PrintLink>
          </>
        }
      >
        작업 공정 {w.docNo}
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      <p className="mt-3 text-sm">
        {w.customerName} · <b>{v.plateNo}</b>{" "}
        {[v.maker, v.model, v.generation].filter(Boolean).join(" ")} · 색상{" "}
        {v.colorCode ?? "—"} · 출고 약속 <b>{w.dueDate ?? "—"}</b>
      </p>

      {isTb && fo?.on && (
        <div
          className={`mt-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs ${follows && (fst?.fails ?? 0) < 2 ? "border-[var(--line)]" : "border-[var(--warn)]"}`}
        >
          <Badge
            tone={follows ? ((fst?.fails ?? 0) < 2 ? "ok" : "warn") : "warn"}
          >
            {follows
              ? (fst?.fails ?? 0) < 2
                ? "관제 따라감"
                : "관제 못 읽음"
              : "자동 배정으로 돌아감"}
          </Badge>
          <span className="text-[var(--muted)]">
            {follows
              ? "테크베이 관제 기록으로 공정이 끝나고 끝낸 사람이 담당이 됩니다(관제는 읽기만). 공장장은 손으로 끝낼 수도 있습니다."
              : fst?.shape
                ? `관제 읽기를 멈췄습니다(${fst.shape}). 이 차는 우리 앱 방식(작업자가 칸을 잡음)으로 진행합니다.`
                : miss?.alerted
                  ? `${miss.why} 이 차만 우리 앱 방식(작업자가 칸을 잡음)으로 진행합니다.`
                  : `관제를 ${fo.fallbackHours}시간 넘게 못 읽어 지금처럼 배정합니다.`}
            {fst?.lastOk
              ? ` 마지막으로 읽은 때 ${seoulDateTime(fst.lastOk)}`
              : " 아직 읽지 않음"}
          </span>
          {boss && (
            <form action={rscFollowNowAction} className="ml-auto">
              <input type="hidden" name="woId" value={w.id} />
              <SubmitButton variant="secondary">
                관제에서 지금 읽기
              </SubmitButton>
            </form>
          )}
        </div>
      )}

      {damages.length > 0 && (
        <div className="mt-4">
          <Card
            title="부위별 작업 진행"
            help={{ kind: "panel", id: "work.progressMap" }}
          >
            <CarMap
              label="부위별 작업 진행(회색=작업 전, 주황=작업 중, 초록=끝)"
              fills={progressFills(damages, prog)}
              pins={progressPins(damages, prog, processLabel)}
              car={carOf(v)}
            />
            <ProgressLegend
              list={damages}
              prog={prog}
              processName={processLabel}
            />
          </Card>
        </div>
      )}

      {link && link.rows.length > 0 && (
        <div className="mt-4">
          <ItemLinkCard rows={link.rows} issues={link.issues} fold="closed" />
        </div>
      )}
      <div className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {parts && (
            <PartsView
              noOf={noOf}
              tagOf={(id) => tags.get(id) ?? ""}
              reqText={new Map((link?.rows ?? []).map((r) => [r.key, r.text]))}
              w={w}
              user={user}
              boss={boss}
              open={open}
              procs={procs}
              perGroup={minGroup}
              checkAll={checkAll}
              colorCode={v.colorCode}
              follows={!!follows}
              eqWarn={eqWarn}
            />
          )}
          {!parts &&
            grouped &&
            groupSteps(w.steps, stepGroups).map((g, gi) => {
              const todo = g.steps.filter((s) => !s.endedAt);
              const mine = boss || g.steps.some((s) => s.assignee === user.id);
              const started = todo.some((s) => s.startedAt);
              const state = g.done
                ? "done"
                : started
                  ? "started"
                  : g.open
                    ? "ready"
                    : "waiting";
              // 앞 묶음이 남아 있어도 막지 않는다(대표 2026-12-05). 차례는 알림만
              const can = open && mine;
              // 묶음당 사진이면 사진을 받을 공정 하나(사진이 필요한 첫 공정)
              const target =
                todo.find(
                  (s) => isProcess(s.process) && procs[s.process].photo,
                ) ?? todo[0];
              const strips = g.steps.filter(
                (s) =>
                  (perGroup
                    ? s === target
                    : !s.endedAt &&
                      isProcess(s.process) &&
                      procs[s.process].photo) || s.photos.length > 0,
              );
              const needsPhoto = todo.some(
                (s) => isProcess(s.process) && procs[s.process].photo,
              );
              const photoNeed = perGroup
                ? needsPhoto
                  ? minGroup || 0
                  : 0
                : todo.filter(
                    (s) => isProcess(s.process) && procs[s.process].photo,
                  ).length;
              const photoHave = perGroup
                ? todo.reduce((a, s) => a + s.photos.length, 0)
                : todo.filter(
                    (s) =>
                      isProcess(s.process) &&
                      procs[s.process].photo &&
                      s.photos.length > 0,
                  ).length;
              const warn = [
                ...new Set(
                  todo
                    .filter((s) => !s.startedAt)
                    .flatMap((s) => eqWarn.get(s.process) ?? []),
                ),
              ];
              return (
                <div key={g.key} id={`group-${g.key}`}>
                  <Card
                    title={`${gi + 1}. ${g.label} (${g.sub})`}
                    help={{ kind: "panel", id: "work.group" }}
                    actions={
                      <Badge
                        tone={
                          state === "done"
                            ? "ok"
                            : state === "started"
                              ? "accent"
                              : state === "ready"
                                ? "warn"
                                : "neutral"
                        }
                      >
                        {
                          {
                            done: "끝",
                            started: "작업 중",
                            ready: "할 차례",
                            waiting: "대기",
                          }[state]
                        }
                      </Badge>
                    }
                  >
                    <div className="space-y-3 text-sm">
                      <ul className="space-y-1">
                        {g.steps.map((s) => (
                          <li key={s.id}>
                            <b>{processLabel(s.process)}</b>
                            {rn(s.process) && (
                              <span className="text-xs text-[var(--muted)]">
                                {" "}
                                (관제 {rn(s.process)})
                              </span>
                            )}{" "}
                            — 담당 {s.assigneeName ?? "미정"}
                            {s.workplaceName &&
                              ` · 작업장 ${s.workplaceName}`}{" "}
                            · 표준{" "}
                            {s.stdMinutes ? fmtMinutes(s.stdMinutes) : "—"}
                            {s.endedAt &&
                              ` · 끝 ${fmtTime(s.endedAt)} (${fmtMinutes(s.actualMinutes ?? 0)})`}
                            <span className="block text-xs text-[var(--muted)]">
                              {s.lineIds
                                .map(lineName)
                                .filter(Boolean)
                                .join(" · ") || "견적 항목 없음(마무리 공정)"}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {state === "waiting" && (
                        <p className="text-xs text-[var(--warn)]">
                          차례 알림: 앞 묶음이 아직 남아 있습니다(막지 않음).
                        </p>
                      )}

                      {boss && open && !g.done && (
                        <details>
                          <summary className="cursor-pointer font-semibold text-[var(--accent)]">
                            {todo.every((s) => s.assignee)
                              ? "묶음 담당·예정 바꾸기"
                              : "묶음 담당 정하기"}
                          </summary>
                          <AssistForm
                            id={`wg-${w.id}-${g.key}`}
                            action={workAction}
                            className="mt-2 grid gap-3 md:grid-cols-3"
                          >
                            <Hidden woId={w.id} intent="assignGroup" />
                            <input type="hidden" name="group" value={g.key} />
                            <SelectField
                              help="work.assignee"
                              name="assignee"
                              required
                              defaultValue={todo[0]?.assignee ?? ""}
                              placeholder="고르기"
                              options={w.workers.map((u) => ({
                                value: u.id,
                                label: `${u.name}(${u.role})`,
                              }))}
                            />
                            <DateField
                              help="work.planDate"
                              name="planDate"
                              defaultValue={todo[0]?.planDate ?? ""}
                              quick={["today", "tomorrow"]}
                            />
                            <div className="self-end">
                              <SubmitButton variant="secondary">
                                담당 저장
                              </SubmitButton>
                            </div>
                          </AssistForm>
                        </details>
                      )}

                      {can && !started && warn.length > 0 && (
                        <div className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2 text-sm">
                          <b>설비 확인</b>
                          <ul className="list-disc pl-5">
                            {warn.map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {can && !started && (
                        <p className="text-[var(--muted)]">
                          시작 단추는 없습니다. 작업 사진을 처음 올린 때가 이
                          묶음의 시작으로 기록되고, 사진 없이 끝내면 앞 묶음이
                          끝난 때부터로 계산합니다.
                        </p>
                      )}

                      {strips.map((s) => (
                        <PhotoStrip
                          key={s.id}
                          fields={{ woId: w.id, stepId: s.id }}
                          upload={uploadStepPhotoAction}
                          remove={removeStepPhotoAction}
                          photos={s.photos}
                          editable={can && !s.endedAt}
                          label={
                            perGroup && s === target
                              ? `${g.label} 사진`
                              : processLabel(s.process)
                          }
                        />
                      ))}

                      {can && todo.length > 0 && (
                        <AssistForm
                          id={`wfg-${w.id}-${g.key}`}
                          action={workAction}
                          className="space-y-3 rounded-md border border-[var(--line)] p-3"
                        >
                          <Hidden woId={w.id} intent="finishGroup" />
                          <input type="hidden" name="group" value={g.key} />
                          <CheckGroup
                            help="work.checks"
                            name="checks"
                            options={todo.flatMap((s) =>
                              isProcess(s.process)
                                ? procs[s.process].checks.map((c) => ({
                                    value: checkValue(s.process, c),
                                    label: `${processLabel(s.process)}: ${c}`,
                                  }))
                                : [],
                            )}
                            allLabel={checkAll ? "모두 이상 없음" : undefined}
                          />
                          <DetailFields
                            processes={todo.map((s) => s.process)}
                            colorCode={v.colorCode}
                          />
                          <TextAreaField
                            help="work.stepNote"
                            name="stepNote"
                            rows={2}
                          />
                          <p
                            className={`text-xs ${photoHave < photoNeed ? "text-[var(--warn)]" : "text-[var(--muted)]"}`}
                          >
                            끝내려면: 자주 검사 모두 확인 · 사진{" "}
                            {perGroup
                              ? photoNeed > 0
                                ? `묶음에 ${photoNeed}장 이상(지금 ${photoHave}장)`
                                : `선택(지금 ${photoHave}장)`
                              : `사진이 필요한 공정마다 1장(${photoHave}/${photoNeed})`}
                          </p>
                          <SubmitButton>묶음 끝</SubmitButton>
                        </AssistForm>
                      )}

                      {g.steps.some((s) => s.endedAt) && (
                        <div className="space-y-1 text-xs text-[var(--muted)]">
                          {g.steps
                            .filter((s) => s.endedAt)
                            .map((s) => (
                              <p key={s.id}>
                                {processLabel(s.process)} 자주 검사:{" "}
                                {s.checks.join(" · ")}
                                {Object.entries(s.detail).length > 0 &&
                                  ` · 기록: ${Object.entries(s.detail)
                                    .map(
                                      ([k, val]) =>
                                        `${DETAIL_LABEL[k] ?? k} ${val}`,
                                    )
                                    .join(" · ")}`}
                                {s.note && ` · 메모: ${s.note}`}
                              </p>
                            ))}
                        </div>
                      )}
                    </div>
                  </Card>
                </div>
              );
            })}
          {!parts &&
            !grouped &&
            w.steps.map((s, i) => {
              const p = isProcess(s.process) ? procs[s.process] : null;
              const mine = s.assignee === user.id || boss;
              const state = s.endedAt
                ? "done"
                : s.startedAt
                  ? "started"
                  : s.blockedBy.length
                    ? "waiting"
                    : "ready";
              return (
                <div key={s.id} id={`step-${s.id}`}>
                  <Card
                    title={`${i + 1}. ${processLabel(s.process)}${rn(s.process) ? ` (관제 ${rn(s.process)})` : ""}`}
                    help={{ kind: "panel", id: "work.step" }}
                    actions={
                      <Badge
                        tone={
                          state === "done"
                            ? "ok"
                            : state === "started"
                              ? "accent"
                              : state === "ready"
                                ? "warn"
                                : "neutral"
                        }
                      >
                        {
                          {
                            done: "끝",
                            started: "작업 중",
                            ready: "시작 가능",
                            waiting: "대기",
                          }[state]
                        }
                      </Badge>
                    }
                  >
                    <div className="space-y-3 text-sm">
                      <p className="text-[var(--muted)]">
                        {s.lineIds.map(lineName).filter(Boolean).join(" · ") ||
                          "견적 항목 없음(마무리 공정)"}
                        {p?.std ? ` — ${p.std}` : ""}
                      </p>
                      <p>
                        {s.workplaceName && (
                          <>
                            작업장 <b>{s.workplaceName}</b> ·{" "}
                          </>
                        )}
                        담당 <b>{s.assigneeName ?? "미정"}</b>
                        {s.mentorName && <> (지도 {s.mentorName})</>} · 예정{" "}
                        {s.planDate ?? "—"} · 표준{" "}
                        {s.stdMinutes ? fmtMinutes(s.stdMinutes) : "—"}
                        {s.startedAt && ` · 시작 ${fmtTime(s.startedAt)}`}
                        {s.endedAt &&
                          ` · 끝 ${fmtTime(s.endedAt)} (${fmtMinutes(s.actualMinutes ?? 0)})`}
                      </p>
                      {state === "waiting" && (
                        <p className="text-xs text-[var(--warn)]">
                          차례 알림(막지 않음): 앞 공정 {s.blockedBy.join(", ")}
                          이(가) 아직 남아 있습니다
                        </p>
                      )}

                      {boss && open && !s.endedAt && (
                        <details>
                          <summary className="cursor-pointer font-semibold text-[var(--accent)]">
                            {s.assignee
                              ? s.wpChoices.length > 1
                                ? "담당·예정·작업장 바꾸기"
                                : "담당·예정 바꾸기"
                              : "담당 정하기"}
                          </summary>
                          <AssistForm
                            id={`wa-${s.id}`}
                            action={workAction}
                            className="mt-2 grid gap-3 md:grid-cols-4"
                          >
                            <Hidden woId={w.id} stepId={s.id} intent="assign" />
                            <SelectField
                              help="work.assignee"
                              name="assignee"
                              required
                              defaultValue={s.assignee ?? ""}
                              placeholder="고르기"
                              options={w.workers.map((u) => ({
                                value: u.id,
                                label: `${u.name}(${u.role}) ${lvText(u.levels, s.process, pb)}`,
                              }))}
                            />
                            <SelectField
                              help="work.mentor"
                              name="mentor"
                              defaultValue={s.mentor ?? ""}
                              placeholder="없음(혼자 작업)"
                              options={w.workers.map((u) => ({
                                value: u.id,
                                label: `${u.name} ${lvText(u.levels, s.process, pb)}`,
                              }))}
                            />
                            <DateField
                              help="work.planDate"
                              name="planDate"
                              defaultValue={s.planDate ?? ""}
                              quick={["today", "tomorrow"]}
                            />
                            <NumberField
                              help="work.stdMinutes"
                              name="stdMinutes"
                              unit="분"
                              min={0}
                              max={6000}
                              defaultValue={s.stdMinutes || null}
                            />
                            {s.wpChoices.length > 1 && (
                              <SelectField
                                help="work.workplace"
                                name="workplaceId"
                                defaultValue={s.workplaceId ?? ""}
                                placeholder="자동(덜 붐비는 곳)"
                                options={s.wpChoices.map((x) => ({
                                  value: x.id,
                                  label: x.name,
                                }))}
                              />
                            )}
                            <div className="md:col-span-4">
                              <SubmitButton variant="secondary">
                                담당 저장
                              </SubmitButton>
                            </div>
                          </AssistForm>
                        </details>
                      )}

                      {(state === "ready" || state === "waiting") &&
                        mine &&
                        s.assignee &&
                        open &&
                        (eqWarn.get(s.process)?.length ?? 0) > 0 && (
                          <div className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2 text-sm">
                            <b>설비 확인</b>
                            <ul className="list-disc pl-5">
                              {eqWarn.get(s.process)!.map((t) => (
                                <li key={t}>{t}</li>
                              ))}
                            </ul>
                            <Link
                              href="/equipment"
                              className="text-xs text-[var(--accent)]"
                            >
                              설비 대장에서 점검하기
                            </Link>
                          </div>
                        )}
                      {(state === "ready" || state === "waiting") &&
                        mine &&
                        s.assignee &&
                        open && (
                          <form action={workAction}>
                            <Hidden woId={w.id} stepId={s.id} intent="start" />
                            <SubmitButton>공정 시작</SubmitButton>
                          </form>
                        )}

                      {(s.startedAt || s.photos.length > 0) && (
                        <PhotoStrip
                          fields={{ woId: w.id, stepId: s.id }}
                          upload={uploadStepPhotoAction}
                          remove={removeStepPhotoAction}
                          photos={s.photos}
                          editable={state === "started" && mine}
                          label={processLabel(s.process)}
                        />
                      )}

                      {state === "started" && mine && p && (
                        <AssistForm
                          id={`wf-${s.id}`}
                          action={workAction}
                          className="space-y-3 rounded-md border border-[var(--line)] p-3"
                        >
                          <Hidden woId={w.id} stepId={s.id} intent="finish" />
                          <CheckGroup
                            help="work.checks"
                            name="checks"
                            options={p.checks.map((c) => ({
                              value: c,
                              label: c,
                            }))}
                            allLabel={checkAll ? "모두 이상 없음" : undefined}
                          />
                          <DetailFields
                            processes={[s.process]}
                            colorCode={v.colorCode}
                          />
                          <TextAreaField
                            help="work.stepNote"
                            name="stepNote"
                            rows={2}
                          />
                          <p
                            className={`text-xs ${p.photo && !s.photos.length ? "text-[var(--warn)]" : "text-[var(--muted)]"}`}
                          >
                            끝내려면: 자주 검사 {p.checks.length}개 모두 확인
                            {p.photo
                              ? ` · 사진 1장 이상(지금 ${s.photos.length}장)`
                              : ""}
                            {s.process === "sheet" ? " · 용접 방식" : ""}
                          </p>
                          <SubmitButton>공정 끝</SubmitButton>
                        </AssistForm>
                      )}

                      {s.endedAt && (
                        <div className="text-xs text-[var(--muted)]">
                          자주 검사: {s.checks.join(" · ")}
                          {Object.entries(s.detail).length > 0 && (
                            <span className="block">
                              기록:{" "}
                              {Object.entries(s.detail)
                                .map(
                                  ([k, val]) =>
                                    `${DETAIL_LABEL[k] ?? k} ${val}`,
                                )
                                .join(" · ")}
                            </span>
                          )}
                          {s.note && (
                            <span className="block">메모: {s.note}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </Card>
                </div>
              );
            })}
        </div>

        <div className="space-y-4 xl:sticky xl:top-[4.5rem]">
          {boss && open && w.steps.some((s) => !s.endedAt) && (
            <Card
              title="남은 것 모두 끝"
              help={{ kind: "panel", id: "work.finishRest" }}
            >
              <form action={workAction} className="flex items-center gap-2">
                <Hidden woId={w.id} intent="finishRest" />
                <span className="text-sm text-[var(--muted)]">
                  남은 {w.steps.filter((s) => !s.endedAt).length}개
                </span>
                <SubmitButton variant="secondary">모두 끝</SubmitButton>
              </form>
            </Card>
          )}
          {!parts &&
            boss &&
            open &&
            w.steps.some((s) => !s.assignee && !s.endedAt) && (
              <Card
                title="한꺼번에 배정"
                help={{ kind: "panel", id: "work.assignRest" }}
              >
                <AssistForm
                  id={`war-${w.id}`}
                  action={workAction}
                  className="space-y-3"
                >
                  <Hidden woId={w.id} intent="assignRest" />
                  <p className="text-sm text-[var(--muted)]">
                    담당 미정 공정{" "}
                    {w.steps.filter((s) => !s.assignee && !s.endedAt).length}
                    개에 같은 담당·예정일을 넣습니다.
                  </p>
                  <SelectField
                    help="work.assignee"
                    name="assignee"
                    required
                    placeholder="고르기"
                    options={w.workers.map((u) => ({
                      value: u.id,
                      label: `${u.name}(${u.role})`,
                    }))}
                  />
                  <DateField
                    help="work.planDate"
                    name="planDate"
                    quick={["today", "tomorrow"]}
                  />
                  <SubmitButton>배정</SubmitButton>
                </AssistForm>
              </Card>
            )}
          <Card title="지시 사항" help={{ kind: "panel", id: "work.header" }}>
            {boss && open ? (
              <AssistForm
                id={`wh-${w.id}`}
                action={workAction}
                className="space-y-3"
              >
                <Hidden woId={w.id} intent="header" />
                <DateField
                  help="work.dueDate"
                  name="dueDate"
                  defaultValue={w.dueDate ?? ""}
                  from={w.dueDate ? `견적 ${w.estimate.docNo}` : undefined}
                  quick={["tomorrow", "week"]}
                />
                <TextAreaField
                  help="work.note"
                  name="note"
                  rows={4}
                  defaultValue={w.note ?? undefined}
                />
                <SubmitButton variant="secondary">저장</SubmitButton>
              </AssistForm>
            ) : (
              <div className="space-y-1 text-sm">
                <p>출고 약속: {w.dueDate ?? "—"}</p>
                <p className="whitespace-pre-line">
                  {w.note ?? "특이 사항 없음"}
                </p>
              </div>
            )}
          </Card>
          <Card title="승인 항목" help={{ kind: "panel", id: "work.lines" }}>
            <ul className="space-y-0.5 text-sm">
              {w.lines.map((l) => (
                <li key={l.id}>
                  {sideText(l.name)}
                  {l.partCode && (
                    <span className="text-xs text-[var(--muted)]">
                      {" "}
                      · 부품 코드 {l.partCode}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

type WO = Awaited<ReturnType<typeof getWorkOrder>>;
type Cell = WO["steps"][number];

/**
 * 파츠×작업 지시서(대표 2026-12-05): 작업마다 한 칸 묶음, 파츠는 칩. 파츠를 고르고 '시작'·'끝'을 누르면
 * 아무도 안 잡은 칸은 누른 사람이 잡는다. 차례는 알림만. 테크베이 차(관제 따라감)는 관제를 읽어 채워진다
 */
function PartsView({
  w,
  user,
  boss,
  open,
  procs,
  perGroup,
  checkAll,
  colorCode,
  follows,
  eqWarn,
  noOf,
  tagOf,
  reqText,
}: {
  w: WO;
  user: { id: string; roles: readonly string[] };
  boss: boolean;
  open: boolean;
  procs: Awaited<ReturnType<typeof loadWorkBasis>>["procs"];
  perGroup: number | false;
  checkAll: boolean;
  colorCode: string | null;
  follows: boolean;
  eqWarn: Map<string, string[]>;
  /** 견적 줄 → 작업항목 번호(②-1) */
  noOf: (l: { damageId: string | null; subNo?: number | null }) => string;
  /** 진단 부위 → 요청 꼬리표(요2·추1) */
  tagOf: (damageId: string) => string;
  /** 요청 꼬리표 → 요청 글(마우스 올릴 때 보임) */
  reqText: Map<string, string>;
}) {
  const tech = boss || user.roles.includes("technician");
  const tasks = [...PART_TASKS, ...CAR_TASKS].filter((p) =>
    w.steps.some((s) => s.process === p),
  );
  const lineName = (lid: string) => {
    const l = w.lines.find((x) => x.id === lid);
    return l ? `${noOf(l)} ${sideText(l.name)}` : "";
  };
  // 칸의 연결 번호: 요청 꼬리표(요2)와 작업항목 번호(③-1·③-2). 관제 작업 번호는 마우스 올릴 때만(대표 2026-12-06)
  const linkOf = (s: Cell) => {
    const ls = s.lineIds.map((lid) => w.lines.find((x) => x.id === lid)).filter((l): l is (typeof w.lines)[number] => !!l);
    const reqs = [...new Set(ls.map((l) => (l.damageId ? tagOf(l.damageId) : "")).filter(Boolean))].join("·");
    const nos = [...new Set(ls.map((l) => noOf(l)))].join("·");
    return [reqs, nos].filter(Boolean).join(" ");
  };
  // 마우스 올릴 때(또는 눌러 초점) 크게 보이는 설명: 요청 글·견적 작업항목·관제 작업 번호(대표 2026-12-06 '글씨가 작다')
  const tipOf = (s: Cell) => {
    const ls = s.lineIds.map((lid) => w.lines.find((x) => x.id === lid)).filter((l): l is (typeof w.lines)[number] => !!l);
    const reqs = [...new Set(ls.map((l) => (l.damageId ? tagOf(l.damageId) : "")).filter(Boolean))];
    if (!ls.length && s.rscTaskId == null) return null;
    return (
      <span
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-30 mt-1 hidden w-max max-w-[min(28rem,90vw)] space-y-1.5 rounded-md border border-[var(--line)] bg-[var(--surface)] p-3 text-sm font-normal leading-snug text-[var(--fg)] shadow-[var(--shadow-lg)] group-hover:block group-focus:block"
      >
        {reqs.length > 0 && (
          <span className="block">
            <span className="block text-xs text-[var(--muted)]">업체 요청</span>
            {reqs.map((t) => (
              <span key={t} className="block">
                <b className="text-[var(--accent)]">{t}</b> {reqText.get(t) ?? ""}
              </span>
            ))}
          </span>
        )}
        {ls.length > 0 && (
          <span className="block">
            <span className="block text-xs text-[var(--muted)]">견적 작업항목</span>
            {ls.map((l) => (
              <span key={l.id} className="block">
                <b>{noOf(l)}</b> {sideText(l.name)}
              </span>
            ))}
          </span>
        )}
        {s.rscTaskId != null && <span className="block text-xs text-[var(--muted)]">관제 작업 번호 {s.rscTaskId}</span>}
      </span>
    );
  };
  return (
    <>
      {tasks.map((p, ti) => {
        const cells = w.steps.filter((s) => s.process === p);
        const left = cells.filter((s) => !s.endedAt);
        const state = !left.length
          ? "done"
          : cells.some((s) => s.startedAt)
            ? "started"
            : "ready";
        const mineOk = (s: Cell) =>
          s.assignee === user.id || boss || (!s.assignee && tech);
        const can = open && left.some(mineOk);
        const subs = subProcs(p);
        const needPhoto = subs.some((x) => isProcess(x) && procs[x].photo);
        const photos = cells.reduce((a, s) => a + s.photos.length, 0);
        const target = left.find(mineOk) ?? left[0];
        const before = [...new Set(left.flatMap((s) => s.before))];
        const warn = [
          ...new Set(
            left.filter((s) => !s.startedAt).flatMap(() => eqWarn.get(p) ?? []),
          ),
        ];
        return (
          <div key={p} id={`task-${p}`}>
            <Card
              title={`${ti + 1}. ${processLabel(p)}`}
              help={{ kind: "panel", id: "work.task" }}
              actions={
                <Badge
                  tone={
                    state === "done"
                      ? "ok"
                      : state === "started"
                        ? "accent"
                        : "warn"
                  }
                >
                  {{ done: "끝", started: "작업 중", ready: "할 것" }[state]}
                </Badge>
              }
            >
              <div className="space-y-2 text-sm">
                <ul className="flex flex-wrap gap-1.5">
                  {cells.map((s) => (
                    <li
                      key={s.id}
                      tabIndex={0}
                      className={`group relative rounded-md border px-2 py-1 text-xs ${s.endedAt ? "border-[var(--ok)] bg-[var(--ok-soft)]" : s.startedAt ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
                    >
                      <span aria-hidden className={s.endedAt ? "text-[var(--ok)]" : s.startedAt ? "text-[var(--accent)]" : "text-[var(--muted)]"}>
                        {s.endedAt ? "✓" : s.startedAt ? "▶" : "○"}
                      </span>{" "}
                      <b>{s.part ?? "차"}</b>
                      {s.stat && (
                        <span
                          className={`ml-1 rounded px-1 ${s.stat === "rsc_only" ? "bg-[var(--line)] text-[var(--muted)]" : "border border-[var(--line-strong)] text-[var(--muted)]"}`}
                          title={s.stat === "follow" ? "파츠 탈부착과 함께 하는 일: 진행만 보고 작업 시간·평가에서 뺍니다" : s.stat === "common" ? `여러 판을 한 번에 하는 공통 작업: 판당 시간 = 걸린 시간 ÷ ${s.panels ?? 1}판` : "견적에 탈부착이 없는데 관제가 붙인 칸: 평가·미완 알림에서 뺍니다. 실제로 뗐으면 공장장이 '실제로 뗌'"}
                        >
                          {STAT_LABEL[s.stat as CellStat]}
                          {s.stat === "common" && s.panels ? ` ${s.panels}판` : ""}
                        </span>
                      )}
                      {linkOf(s) && <span className="text-[var(--muted)]"> {linkOf(s)}</span>} · {s.assigneeName ?? "미정"}
                      {s.endedAt
                        ? ` · 끝 ${fmtTime(s.endedAt)}${s.rscAuto ? "(관제 저절로)" : ""}`
                        : s.startedAt
                          ? ` · ${fmtTime(s.startedAt)}~`
                          : " · 안 함"}
                      {s.workplaceName && ` · ${s.workplaceName}`}
                      {tipOf(s)}
                    </li>
                  ))}
                </ul>
                {before.length > 0 && (
                  <p className="text-xs text-[var(--warn)]">
                    차례 알림(막지 않음): {before.join(", ")} 남음
                  </p>
                )}
                {can && warn.length > 0 && (
                  <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2 text-xs">
                    설비 확인: {warn.join(" / ")}
                  </p>
                )}
                {target && can && (needPhoto || target.photos.length > 0) && (
                  <PhotoStrip
                    fields={{ woId: w.id, stepId: target.id }}
                    upload={uploadStepPhotoAction}
                    remove={removeStepPhotoAction}
                    photos={target.photos}
                    editable={!target.endedAt}
                    label={`${processLabel(p)} 사진`}
                  />
                )}
                {can && (
                  <AssistForm
                    id={`wt-${w.id}-${p}`}
                    action={workAction}
                    className="space-y-2 rounded-md border border-[var(--line)] p-2"
                  >
                    <input type="hidden" name="woId" value={w.id} />
                    <input type="hidden" name="process" value={p} />
                    <CellPick
                      help="work.cells"
                      name="cells"
                      options={left.filter(mineOk).map((s) => ({
                        value: s.id,
                        label: s.part ?? "차",
                        doing: !!s.startedAt,
                        sub: s.startedAt
                          ? `${s.assigneeName ?? ""} ${fmtTime(s.startedAt)}~${s.workplaceName ? ` · ${s.workplaceName}` : ""}`.trim()
                          : s.assignee && s.assignee !== user.id
                            ? `안 함 · ${s.assigneeName ?? ""} 담당`
                            : "안 함",
                      }))}
                      startValue="startCells"
                      endValue="finishCells"
                      between={
                        <>
                        <details>
                          <summary className="cursor-pointer text-xs text-[var(--accent)]">
                            끝낼 때: 자주 검사
                            {subs.some(
                              (x) => x === "sheet" || x === "color" || x === "dry",
                            )
                              ? "·기록"
                              : ""}
                          </summary>
                          <div className="mt-2 space-y-2">
                            <CheckGroup
                              help="work.checks"
                              name="checks"
                              options={subs.flatMap((x) =>
                                isProcess(x)
                                  ? procs[x].checks.map((c) => ({
                                      value: checkValue(x, c),
                                      label:
                                        subs.length > 1
                                          ? `${processLabel(x) === processLabel(p) ? "도장" : processLabel(x)}: ${c}`
                                          : c,
                                    }))
                                  : [],
                              )}
                              allLabel={checkAll ? "모두 이상 없음" : undefined}
                            />
                            <DetailFields processes={subs} colorCode={colorCode} />
                            <TextAreaField
                              help="work.stepNote"
                              name="stepNote"
                              rows={2}
                            />
                          </div>
                        </details>
                        {needPhoto && (
                          <p
                            className={`text-xs ${perGroup === false && photos < 1 ? "text-[var(--warn)]" : "text-[var(--muted)]"}`}
                          >
                            사진{" "}
                            {perGroup === false
                              ? `1장 이상(지금 ${photos}장)`
                              : perGroup > 0
                                ? `${perGroup}장 이상(지금 ${photos}장)`
                                : `선택(지금 ${photos}장)`}
                          </p>
                        )}
                        </>
                      }
                    />
                  </AssistForm>
                )}
                {(() => {
                  // 자리 바꾸기(대표 2026-12-06): 작업 중인 내 칸(공장장은 모든 칸)을 같은 종류의 다른 작업장으로. 고를 곳이 둘 이상일 때만
                  const movable = open ? left.filter((s) => s.startedAt && mineOk(s) && s.wpChoices.length > 1) : [];
                  if (!movable.length) return null;
                  return (
                    <details>
                      <summary className="cursor-pointer text-xs text-[var(--accent)]">
                        자리 바꾸기
                      </summary>
                      <AssistForm
                        id={`wtm-${w.id}-${p}`}
                        action={workAction}
                        className="mt-2 flex flex-wrap items-end gap-2"
                      >
                        <Hidden woId={w.id} intent="moveCell" />
                        <SelectField
                          help="work.moveCell"
                          name="cell"
                          required
                          defaultValue={movable.length === 1 ? movable[0].id : undefined}
                          placeholder="고르기"
                          options={movable.map((s) => ({
                            value: s.id,
                            label: `${s.part ?? "차"}${s.workplaceName ? ` (지금 ${s.workplaceName})` : ""}`,
                          }))}
                        />
                        <SelectField
                          help="work.workplace"
                          name="workplaceId"
                          required
                          placeholder="고르기"
                          options={movable[0].wpChoices.map((x) => ({ value: x.id, label: x.name }))}
                        />
                        <SubmitButton variant="secondary">자리 저장</SubmitButton>
                      </AssistForm>
                    </details>
                  );
                })()}
                {boss && open && cells.some((s) => s.stat === "rsc_only" || s.statFixed) && (
                  <details>
                    <summary className="cursor-pointer text-xs text-[var(--accent)]">
                      관제만 칸 확인(공장장)
                    </summary>
                    {(["1", "0"] as const).map((on) => {
                      const opts = cells.filter((s) => (on === "1" ? s.stat === "rsc_only" : s.statFixed));
                      return opts.length ? (
                        <AssistForm
                          key={on}
                          id={`wtx-${w.id}-${p}-${on}`}
                          action={workAction}
                          className="mt-2 flex flex-wrap items-end gap-2"
                        >
                          <Hidden woId={w.id} intent="fixDetach" />
                          <input type="hidden" name="on" value={on} />
                          <CheckGroup
                            help="work.fixDetach"
                            name="cells"
                            options={opts.map((s) => ({ value: s.id, label: `${s.part ?? "차"} ${on === "1" ? "· 관제만" : "· 실제로 뗌"}` }))}
                          />
                          <SubmitButton variant="secondary">{on === "1" ? "실제로 뗌" : "관제만으로 되돌리기"}</SubmitButton>
                        </AssistForm>
                      ) : null;
                    })}
                  </details>
                )}
                {boss && open && cells.some((s) => s.endedAt) && (
                  <details>
                    <summary className="cursor-pointer text-xs text-[var(--accent)]">
                      끝 되돌리기(공장장)
                    </summary>
                    <AssistForm
                      id={`wtr-${w.id}-${p}`}
                      action={workAction}
                      className="mt-2 flex flex-wrap items-end gap-2"
                    >
                      <Hidden woId={w.id} intent="reopenCells" />
                      <CheckGroup
                        help="work.reopen"
                        name="cells"
                        options={cells
                          .filter((s) => s.endedAt)
                          .map((s) => ({
                            value: s.id,
                            label: `${s.part ?? "차"} · 끝 ${fmtTime(s.endedAt!)}`,
                          }))}
                      />
                      <SubmitButton variant="secondary">끝 되돌리기</SubmitButton>
                    </AssistForm>
                  </details>
                )}
                {boss && open && left.length > 0 && (
                  <details>
                    <summary className="cursor-pointer text-xs text-[var(--accent)]">
                      담당 정하기(공장장)
                    </summary>
                    <AssistForm
                      id={`wta-${w.id}-${p}`}
                      action={workAction}
                      className="mt-2 flex flex-wrap items-end gap-2"
                    >
                      <Hidden woId={w.id} intent="assignCells" />
                      <CheckGroup
                        help="work.cells"
                        name="cells"
                        options={left.map((s) => ({
                          value: s.id,
                          label: s.part ?? "차",
                        }))}
                        defaultChecked={left
                          .filter((s) => !s.assignee)
                          .map((s) => s.id)}
                      />
                      <SelectField
                        help="work.assignee"
                        name="assignee"
                        required
                        placeholder="고르기"
                        options={[
                          ...w.workers.map((u) => ({
                            value: u.id,
                            label: `${u.name}(${u.role})`,
                          })),
                          { value: "__none", label: "미정(비우기, 시작 전 칸만)" },
                        ]}
                      />
                      <SubmitButton variant="secondary">
                        담당 저장
                      </SubmitButton>
                    </AssistForm>
                  </details>
                )}
                {cells.some(
                  (s) =>
                    s.endedAt &&
                    (s.checks.length || Object.keys(s.detail).length || s.note),
                ) && (
                  <div className="space-y-0.5 text-xs text-[var(--muted)]">
                    {cells
                      .filter(
                        (s) =>
                          s.endedAt &&
                          (s.checks.length ||
                            Object.keys(s.detail).length ||
                            s.note),
                      )
                      .map((s) => (
                        <p key={s.id}>
                          {s.part ?? "차"}:{" "}
                          {s.checks.length
                            ? `자주 검사 ${s.checks.length}개`
                            : ""}
                          {Object.entries(s.detail).length > 0 &&
                            ` · 기록: ${Object.entries(s.detail)
                              .map(
                                ([k, val]) => `${DETAIL_LABEL[k] ?? k} ${val}`,
                              )
                              .join(" · ")}`}
                          {s.note && ` · ${s.note}`}
                        </p>
                      ))}
                  </div>
                )}
              </div>
            </Card>
          </div>
        );
      })}
    </>
  );
}
