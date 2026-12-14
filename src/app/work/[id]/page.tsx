import { damageTags, lineLabeler } from "@/modules/repair/item-link";
import { rscPartInfo } from "@/modules/repair/rsc-part-tags";
import { STAT_LABEL, fitLineIds, partRows, type CellStat } from "@/modules/repair/parts-task";
import { itemLinkOf } from "@/modules/repair/item-link-store";
import { ItemLinkCard } from "../../repairs/item-link-card";
import { can } from "@/modules/auth/permissions";
import { PrintLink } from "../../_print-link";
import Link from "@/app/_link";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { getWorkOrder } from "@/modules/repair/work";
import {
  followsRo,
  followMissing,
  followOpts,
  followState,
  techbayRoIds,
} from "@/modules/partner/rsc-follow-state";
import { seoulDateTime } from "@/modules/platform/time";
import { processEquipmentWarnings } from "@/modules/equipment/service";
import {
  WO_STATUS_LABEL,
  damageProgress,
  processLabel,
  workKind,
} from "@/modules/repair/work-rules";
import { CAR_TASKS, PART_TASKS } from "@/modules/repair/parts-task";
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
  CheckGroup,
  DateField,
  SelectField,
  TextAreaField,
} from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import {
  Badge,
  Card,
  ErrorBox,
  Notice,
  PageTitle,
  fmtTime,
} from "../../_ui";
import {
  rscFollowNowAction,
  workAction,
} from "../actions";
import { sideText } from "@/modules/repair/side-words";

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
  const w = await getWorkOrder(db, id);
  // 간소화 '공정 3묶음'(simple.step_groups)·'공정 사진 묶음 단위로 받기'(simple.photo_per_group, 보험 건 제외)
  // 파츠×작업 지시서(대표 2026-12-05)는 만들 때 방식 그대로. 예전 지시서는 3묶음·공정마다(백업 방식)
  const parts = w.mode === "parts";
  const boss = can(user, "work.assign");
  // 작업은 작업 공정·태블릿·내 작업에서 한다(대표 2026-12-11). 이 화면은 공장장 관리만 — 다른 사람은 작업 지시서 종이로
  if (!boss) redirect(`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker`);
  const open = w.status !== "done";
  // 칸이 다 끝나도 최종 검사·상품화 완료 전(검사 대기)에는 공장장이 끝을 되돌릴 수 있다(대표 2026-12-13)
  const canReopen = open || w.ro.status === "inspecting";
  const v = w.vehicle;
  // 시작 전에 보여 줄 설비 경고(STD-08 5.4)
  const damages = await listDamage(db, w.ro.id);
  // 작업항목 번호(②-1)를 견적 줄 이름 앞에(대표 2026-12-06 번호 사슬)
  const noOf = lineLabeler(damages);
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
  // 요청 항목 진행표(접어 둠)·파츠 이름표의 요N·②-1(대표 2026-12-06). '작업 안 끝남'은 출고 때만
  const linkAll = isTb ? await itemLinkOf(db, w.ro.id) : null;
  const link = linkAll && { ...linkAll, issues: ["ready", "delivered"].includes(w.ro.status) ? linkAll.issues : linkAll.issues.filter((i) => i.at !== "release") };
  const tags = damageTags(damages, isTb);
  // 같은 이름 관제 파츠(기타 부품 #1·#2·#3)는 관제처럼 번호와 맡은 요청 글로 구분(대표 2026-12-12)
  const pname = new Map<string, string>();
  if (parts) {
    const rp = await rscPartInfo(db, w.steps, [w.ro.id]);
    for (const r of partRows(w.steps.filter((s) => s.part).map((s) => ({ ...s, ...rp.of(s.rscTaskId) }))))
      for (const c of r.cells) pname.set(c.id, r.tag ? `${r.name} · ${r.tag}` : r.name);
  }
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
              title="차에 붙여 둘 한 장(금액 없음, 견적 항목별·파츠별)"
            >
              작업 지시서
            </PrintLink>
          </>
        }
      >
        공정 관리 · {v.plateNo}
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
              pname={pname}
              noOf={noOf}
              tagOf={(id) => tags.get(id) ?? ""}
              reqText={new Map((link?.rows ?? []).map((r) => [r.key, r.text]))}
              w={w}
              user={user}
              boss={boss}
              open={open}
              canReopen={canReopen}
              follows={!!follows}
              eqWarn={eqWarn}
            />
          )}
          {!parts && (
            <p className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
              예전 공정 방식으로 만든 지시서입니다. 이 방식은 더 쓰지 않습니다(작업은 작업 공정 화면·태블릿·내 작업의 파츠×작업 칸으로). 남은 공정은 오른쪽 &apos;남은 것 모두 끝&apos;으로 닫습니다.
            </p>
          )}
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
  pname,
  w,
  user,
  boss,
  open,
  canReopen,
  follows,
  eqWarn,
  noOf,
  tagOf,
  reqText,
}: {
  /** 칸 → 파츠 이름(같은 이름 여럿이면 '기타 부품 #2 · 앞 범퍼 하단 클래딩') */
  pname: Map<string, string>;
  w: WO;
  user: { id: string; roles: readonly string[] };
  boss: boolean;
  open: boolean;
  /** 끝 되돌리기: 열린 지시서 + 검사 대기(대표 2026-12-13) */
  canReopen: boolean;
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
  // 칸의 견적 줄: 그 칸 작업에 맞는 줄만(도어캐치 탈착·부착 칸에 도장 줄이 붙지 않게, 대표 2026-12-12)
  const cellLines = (s: Cell) => {
    const all = s.lineIds.map((lid) => w.lines.find((x) => x.id === lid)).filter((l): l is (typeof w.lines)[number] => !!l);
    const ids = fitLineIds(s.process, all.map((l) => l.id), (id) => {
      const l = all.find((x) => x.id === id);
      return l ? workKind(l) : null;
    });
    return all.filter((l) => ids.includes(l.id));
  };
  // 칸의 연결 번호: 요청 꼬리표(요2)와 작업항목 번호(③-1·③-2). 관제 작업 번호는 마우스 올릴 때만(대표 2026-12-06)
  const linkOf = (s: Cell) => {
    const ls = cellLines(s);
    const reqs = [...new Set(ls.map((l) => (l.damageId ? tagOf(l.damageId) : "")).filter(Boolean))].join("·");
    const nos = [...new Set(ls.map((l) => noOf(l)))].join("·");
    return [reqs, nos].filter(Boolean).join(" ");
  };
  // 마우스 올릴 때(또는 눌러 초점) 크게 보이는 설명: 요청 글·견적 작업항목·관제 작업 번호(대표 2026-12-06 '글씨가 작다')
  const tipOf = (s: Cell) => {
    const ls = cellLines(s);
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
                      <b>{(pname.get(s.id) ?? s.part ?? "차")}</b>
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
                            label: `${(pname.get(s.id) ?? s.part ?? "차")}${s.workplaceName ? ` (지금 ${s.workplaceName})` : ""}`,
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
                            options={opts.map((s) => ({ value: s.id, label: `${(pname.get(s.id) ?? s.part ?? "차")} ${on === "1" ? "· 관제만" : "· 실제로 뗌"}` }))}
                          />
                          <SubmitButton variant="secondary">{on === "1" ? "실제로 뗌" : "관제만으로 되돌리기"}</SubmitButton>
                        </AssistForm>
                      ) : null;
                    })}
                  </details>
                )}
                {boss && canReopen && cells.some((s) => s.endedAt) && (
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
                            label: `${(pname.get(s.id) ?? s.part ?? "차")} · 끝 ${fmtTime(s.endedAt!)}`,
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
                          label: (pname.get(s.id) ?? s.part ?? "차"),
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
                          {(pname.get(s.id) ?? s.part ?? "차")}:{" "}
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
