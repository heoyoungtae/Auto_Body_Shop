import { rscPartInfo } from "@/modules/repair/rsc-part-tags";
import { partRows } from "@/modules/repair/parts-task";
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
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { processEquipmentWarnings } from "@/modules/equipment/service";
import {
  WO_STATUS_LABEL,
  damageProgress,
  processLabel,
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
import { boardCarOf } from "@/modules/repair/parts-board";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { reportSummaries } from "@/modules/repair/work-report";
import { BoardGrid } from "../board/board-grid";
import { TabletScreen } from "../tablet/tablet-screen";
import { tabletData } from "../tablet/tablet-data";
import { loadTablet } from "@/modules/repair/tablet";
import { dayStatus } from "@/modules/staff/punch";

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
  // 차 한 대 공정을 작업 공정 보드와 같은 칸으로 진행(대표 2026-12-15). 기술자도 들어와 칸을 누른다(관리 단추는 공장장만). 그 밖의 사람은 작업 지시서 종이로
  if (!boss && !user.roles.includes("technician")) redirect(`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker`);
  const open = w.status !== "done";
  // 칸이 다 끝나도 최종 검사·상품화 완료 전(검사 대기)에는 공장장이 끝을 되돌릴 수 있다(대표 2026-12-13)
  const canReopen = open || w.ro.status === "inspecting";
  const v = w.vehicle;
  // 시작 전에 보여 줄 설비 경고(STD-08 5.4)
  const damages = await listDamage(db, w.ro.id);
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
  // 같은 이름 관제 파츠(기타 부품 #1·#2·#3)는 관제처럼 번호와 맡은 요청 글로 구분(대표 2026-12-12)
  const pname = new Map<string, string>();
  if (parts) {
    const rp = await rscPartInfo(db, w.steps, [w.ro.id]);
    for (const r of partRows(w.steps.filter((s) => s.part).map((s) => ({ ...s, ...rp.ofCell(s) }))))
      for (const c of r.cells) pname.set(c.id, r.tag ? `${r.name} · ${r.tag}` : r.name);
  }
  const now = new Date();
  const [car, ptCfg, reports] = parts
    ? await Promise.all([boardCarOf(db, w.id, now), loadPartsTask(db), reportSummaries(db, [w.ro.id])])
    : [null, null, null];
  const gridTasks = car ? [...PART_TASKS, ...CAR_TASKS].filter((t) => car.cells.some((x) => x.process === t)) : [];
  // 태블릿과 같은 칸·같은 누르기(대표 2026-12-15 "작업자나 공장장·대표가 태블릿에서 하는 작업을 이 화면에서"). 누르는 사람 = 로그인한 본인
  const tab = parts
    ? await (async () => {
        const cfg = await loadTablet(db);
        const st = await dayStatus(db, user.id, seoulDate(now), now);
        const b = await tabletData(db, user.viewBranchId, cfg, () => user.id, st.open);
        const one = b.cars.filter((c) => c.id === w.id);
        if (!one.length) return null;
        const used = new Set(one.flatMap((c) => c.rows.flatMap((r) => r.cells.filter((x) => !!x).map((x) => x!.process))));
        const keep = b.tasks.map((t, i) => [t, i] as const).filter(([t]) => used.has(t.key));
        const cars = one.map((c) => ({ ...c, rows: c.rows.map((r) => ({ ...r, cells: keep.map(([, i]) => r.cells[i]) })) }));
        const workers = b.workers.some((x) => x.id === user.id) ? b.workers : [...b.workers, { id: user.id, name: user.name, skills: [], inToday: st.open }];
        return { ...b, cars, tasks: keep.map(([t]) => t), workers, worker: user.id };
      })()
    : null;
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
      {/* 공정 진행은 폭 끝까지(태블릿 칸 크기 그대로, 대표 2026-12-15) */}
      <div className="mt-4">
      {parts && (tab || (car && ptCfg && reports)) && (
        <Card title="공정 진행" help={{ kind: "panel", id: "work.grid" }}>
          {tab ? (
            <TabletScreen help="work.order" embed {...tab} notice={null} error={null} />
          ) : (
            car &&
            ptCfg &&
            reports && (
              // 합격해 보드에서 빠진 차: 보기만
              <BoardGrid single past cars={[car]} tasks={gridTasks} user={user} back={`/work/${w.id}`} jam={null} now={now} jamCfg={ptCfg.jam} nobody={[]} reports={reports} />
            )
          )}
          {(() => {
            // 설비 확인(STD-08 5.4): 아직 시작 안 한 칸이 있는 작업의 설비 경고만
            const warn = car ? [...new Set(gridTasks.flatMap((t) => (car.cells.some((x) => x.process === t && !x.startedAt && !x.endedAt) ? (eqWarn.get(t) ?? []) : [])))] : [];
            return warn.length ? (
              <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2 text-xs">설비 확인: {warn.join(" / ")}</p>
            ) : null;
          })()}
        </Card>
      )}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {parts && boss && <ManageCells pname={pname} w={w} open={open} canReopen={canReopen} />}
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
/**
 * 칸 관리(공장장, 대표 2026-12-15): 칸 진행은 위 '공정 진행' 칸(작업 공정 보드와 같은 모양)에서 누르고,
 * 여기는 여러 칸을 한꺼번에 고치는 일만 — 담당 정하기·자리 바꾸기·끝 되돌리기·관제만 칸 확인. 작업 이름은 고르기 글에 붙인다.
 */
function ManageCells({
  pname,
  w,
  open,
  canReopen,
}: {
  /** 칸 → 파츠 이름(같은 이름 여럿이면 '기타 부품 #2 · 앞 범퍼 하단 클래딩') */
  pname: Map<string, string>;
  w: WO;
  open: boolean;
  /** 끝 되돌리기: 열린 지시서 + 검사 대기(대표 2026-12-13) */
  canReopen: boolean;
}) {
  const order = [...PART_TASKS, ...CAR_TASKS] as string[];
  const cells = [...w.steps].sort((a, b) => order.indexOf(a.process) - order.indexOf(b.process));
  const name = (s: Cell) => `${pname.get(s.id) ?? s.part ?? "차"} ${processLabel(s.process)}`;
  const left = cells.filter((s) => !s.endedAt);
  const movable = open ? left.filter((s) => s.startedAt && s.wpChoices.length > 1) : [];
  const done = canReopen ? cells.filter((s) => s.endedAt) : [];
  const rscOnly = open ? cells.filter((s) => s.stat === "rsc_only") : [];
  const fixed = open ? cells.filter((s) => s.statFixed) : [];
  const notes = cells.filter((s) => s.endedAt && (s.checks.length || Object.keys(s.detail).length || s.note));
  if (!(open && left.length) && !movable.length && !done.length && !rscOnly.length && !fixed.length && !notes.length) return null;
  return (
    <Card title="칸 관리" help={{ kind: "panel", id: "work.manage" }}>
      <div className="space-y-2 text-sm">
        {open && left.length > 0 && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">담당 정하기</summary>
            <AssistForm id={`wta-${w.id}`} action={workAction} className="mt-2 flex flex-wrap items-end gap-2">
              <Hidden woId={w.id} intent="assignCells" />
              <CheckGroup
                help="work.cells"
                name="cells"
                options={left.map((s) => ({ value: s.id, label: name(s) }))}
                defaultChecked={left.filter((s) => !s.assignee).map((s) => s.id)}
              />
              <SelectField
                help="work.assignee"
                name="assignee"
                required
                placeholder="고르기"
                options={[
                  ...w.workers.map((u) => ({ value: u.id, label: `${u.name}(${u.role})` })),
                  { value: "__none", label: "미정(비우기, 시작 전 칸만)" },
                ]}
              />
              <SubmitButton variant="secondary">담당 저장</SubmitButton>
            </AssistForm>
          </details>
        )}
        {movable.length > 0 && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">자리 바꾸기</summary>
            <AssistForm id={`wtm-${w.id}`} action={workAction} className="mt-2 flex flex-wrap items-end gap-2">
              <Hidden woId={w.id} intent="moveCell" />
              <SelectField
                help="work.moveCell"
                name="cell"
                required
                defaultValue={movable.length === 1 ? movable[0].id : undefined}
                placeholder="고르기"
                options={movable.map((s) => ({
                  value: s.id,
                  label: `${name(s)}${s.workplaceName ? ` (지금 ${s.workplaceName})` : ""}`,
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
        )}
        {done.length > 0 && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">끝 되돌리기(여러 칸)</summary>
            <AssistForm id={`wtr-${w.id}`} action={workAction} className="mt-2 flex flex-wrap items-end gap-2">
              <Hidden woId={w.id} intent="reopenCells" />
              <CheckGroup
                help="work.reopen"
                name="cells"
                options={done.map((s) => ({ value: s.id, label: `${name(s)} · 끝 ${fmtTime(s.endedAt!)}` }))}
              />
              <SubmitButton variant="secondary">끝 되돌리기</SubmitButton>
            </AssistForm>
          </details>
        )}
        {(rscOnly.length > 0 || fixed.length > 0) && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">관제만 칸 확인</summary>
            {(["1", "0"] as const).map((on) => {
              const opts = on === "1" ? rscOnly : fixed;
              return opts.length ? (
                <AssistForm key={on} id={`wtx-${w.id}-${on}`} action={workAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <Hidden woId={w.id} intent="fixDetach" />
                  <input type="hidden" name="on" value={on} />
                  <CheckGroup
                    help="work.fixDetach"
                    name="cells"
                    options={opts.map((s) => ({ value: s.id, label: `${name(s)} ${on === "1" ? "· 관제만" : "· 실제로 뗌"}` }))}
                  />
                  <SubmitButton variant="secondary">{on === "1" ? "실제로 뗌" : "관제만으로 되돌리기"}</SubmitButton>
                </AssistForm>
              ) : null;
            })}
          </details>
        )}
        {notes.length > 0 && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">끝낸 칸 기록 {notes.length}</summary>
            <div className="mt-1 space-y-0.5 text-xs text-[var(--muted)]">
              {notes.map((s) => (
                <p key={s.id}>
                  {name(s)}: {s.checks.length ? `자주 검사 ${s.checks.length}개` : ""}
                  {Object.entries(s.detail).length > 0 &&
                    ` · 기록: ${Object.entries(s.detail)
                      .map(([k, val]) => `${DETAIL_LABEL[k] ?? k} ${val}`)
                      .join(" · ")}`}
                  {s.note && ` · ${s.note}`}
                </p>
              ))}
            </div>
          </details>
        )}
      </div>
    </Card>
  );
}
