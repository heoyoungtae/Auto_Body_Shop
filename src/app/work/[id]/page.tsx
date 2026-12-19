import { Plate } from "@/app/_plate";
// 공정 관리(차 한 대, 대표 2026-12-15): 위 = 차 그림·견적 항목(작업장 태블릿 견적 창과 같은 모양), 가운데 = 공정 진행(태블릿과 같은 칸·누르기),
// 아래 = 특이 사항(출고 약속·내용, 대표 2026-12-15 "지시사항을 특이사항으로"). 대표 "이미지 스타일은 이 그림처럼, 공정, 지시사항. 나머지는 없애도" — 부위별 진행 그림·요청 항목 진행표·칸 관리·승인 항목은 뺐다.
// 누르는 사람은 로그인한 본인(작업자·공장장·대표). 그 밖의 사람은 작업 지시서 종이로.
import { can } from "@/modules/auth/permissions";
import { PrintLink } from "../../_print-link";
import Link from "@/app/_link";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { getWorkOrder } from "@/modules/repair/work";
import { seoulDate } from "@/modules/platform/time";
import { processEquipmentWarnings } from "@/modules/equipment/service";
import { WO_STATUS_LABEL } from "@/modules/repair/work-rules";
import { CAR_TASKS, PART_TASKS } from "@/modules/repair/parts-task";
import { AssistForm } from "../../_assist";
import { InlineDate, InlineMemo } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { workAction } from "../actions";
import { boardCarOf } from "@/modules/repair/parts-board";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { reportSummaries } from "@/modules/repair/work-report";
import { tabletEstimate } from "@/modules/repair/tablet-estimate";
import { BoardGrid } from "../board/board-grid";
import { TabletScreen } from "../tablet/tablet-screen";
import { tabletData } from "../tablet/tablet-data";
import { EstimateBody, EstimateHead } from "../tablet/estimate-window";
import { loadTablet } from "@/modules/repair/tablet";
import { dayStatus } from "@/modules/staff/punch";

function Hidden({ woId, intent }: { woId: string; intent: string }) {
  return (
    <>
      <input type="hidden" name="woId" value={woId} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

export default async function WorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const [{ id }, { error, notice }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  // 작업 지시서 번호(uuid)가 아닌 주소(/work/list 등 직접 친 주소)는 DB 오류 대신 작업 목록으로
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) redirect("/work");
  const db = await getDb();
  const w = await getWorkOrder(db, id);
  const parts = w.mode === "parts";
  const boss = can(user, "work.assign");
  // 기술자도 들어와 칸을 누른다(대표 2026-12-15). 특이 사항 고치기는 공장장·대표만
  if (!boss && !user.roles.includes("technician")) redirect(`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker`);
  const open = w.status !== "done";
  const v = w.vehicle;
  const now = new Date();
  const est = await tabletEstimate(db, w.ro.id);
  const [car, ptCfg, reports] = parts
    ? await Promise.all([boardCarOf(db, w.id, now), loadPartsTask(db), reportSummaries(db, [w.ro.id])])
    : [null, null, null];
  const gridTasks = car ? [...PART_TASKS, ...CAR_TASKS].filter((t) => car.cells.some((x) => x.process === t)) : [];
  // 태블릿과 같은 칸·같은 누르기(대표 2026-12-15 "작업자나 공장장·대표가 태블릿에서 하는 작업을 이 화면에서"). 누르는 사람 = 로그인한 본인
  const tab = parts
    ? await (async () => {
        const cfg = await loadTablet(db);
        const st = await dayStatus(db, user.id, seoulDate(now), now);
        const b = await tabletData(db, user.viewBranchId, cfg, () => user.id, st.open, { carTasks: "row" });
        const one = b.cars.filter((c) => c.id === w.id);
        if (!one.length) return null;
        const used = new Set(one.flatMap((c) => c.rows.flatMap((r) => r.cells.flatMap((x) => (x ? [x.process] : [])))));
        const keep = b.tasks.map((t, i) => [t, i] as const).filter(([t]) => used.has(t.key));
        const cars = one.map((c) => ({ ...c, rows: c.rows.map((r) => ({ ...r, cells: keep.map(([, i]) => r.cells[i]) })) }));
        const workers = b.workers.some((x) => x.id === user.id) ? b.workers : [...b.workers, { id: user.id, name: user.name, skills: [], inToday: st.open }];
        return { ...b, cars, tasks: keep.map(([t]) => t), workers, worker: user.id };
      })()
    : null;
  // 설비 확인(STD-08 5.4): 아직 시작 안 한 칸이 있는 작업의 설비 경고만
  const waitTasks = [...new Set(w.steps.filter((s) => !s.startedAt && !s.endedAt).map((s) => s.process))];
  const warn = [...new Set((await Promise.all(waitTasks.map((p) => processEquipmentWarnings(db, p)))).flat())];

  return (
    <div>
      <PageTitle
        help="work.order"
        std="F-04-01 작업 지시서"
        sub={
          <>
            <Link href={`/repairs/${w.ro.id}/estimate/${w.estimate.id}`} className="text-[var(--accent)]">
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
            <Badge tone={w.status === "done" ? "ok" : w.status === "working" ? "accent" : "warn"}>{WO_STATUS_LABEL[w.status]}</Badge>
            <PrintLink href={`/repairs/${w.ro.id}/estimate/${w.estimate.id}/worker`} variant="secondary" title="차에 붙여 둘 한 장(금액 없음, 견적 항목별·파츠별)">
              작업 지시서
            </PrintLink>
          </>
        }
      >
        공정 관리 · <Plate v={v.plateNo} />
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}

      {/* 차 그림·견적 항목: 작업장 태블릿 견적 창과 같은 모양(대표 2026-12-15 "이미지 스타일은 이 그림처럼") */}
      <div className="mt-4">
        <Card
          help={{ kind: "panel", id: "work.estMap" }}
          title={
            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[20px] font-extrabold">
                <Plate v={v.plateNo} />
                {est.model ? ` · ${est.model}` : ""}
              </span>
              <span className="text-base font-normal">
                <EstimateHead est={est} />
              </span>
            </span>
          }
        >
          <EstimateBody est={est} layout="inline" />
        </Card>
      </div>

      {parts && (tab || (car && ptCfg && reports)) && (
        <div className="mt-4">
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
            {warn.length > 0 && <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2 text-xs">설비 확인: {warn.join(" / ")}</p>}
          </Card>
        </div>
      )}
      {!parts && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">예전 공정 방식으로 만든 지시서입니다. 이 방식은 더 쓰지 않습니다. 남은 공정은 &apos;모두 끝&apos;으로 닫습니다.</span>
          {boss && open && w.steps.some((s) => !s.endedAt) && (
            <form action={workAction}>
              <Hidden woId={w.id} intent="finishRest" />
              <SubmitButton variant="secondary">모두 끝</SubmitButton>
            </form>
          )}
        </div>
      )}

      <div className="mt-4">
        <Card title="특이 사항" help={{ kind: "panel", id: "work.header" }}>
          {/* 한 줄(대표 2026-12-15 "지시사항 정리정돈"): 출고 약속(요일) · 특이 사항(적는 만큼 늘어남) · 저장 */}
          {boss && open ? (
            <AssistForm id={`wh-${w.id}`} action={workAction} className="flex flex-wrap items-start gap-x-3 gap-y-2">
              <Hidden woId={w.id} intent="header" />
              <InlineDate help="work.dueDate" name="dueDate" label="출고 약속" defaultValue={w.dueDate ?? ""} />
              <InlineMemo help="work.note" name="note" label="내용" defaultValue={w.note ?? undefined} after={<SubmitButton variant="secondary">저장</SubmitButton>} />
            </AssistForm>
          ) : (
            <p className="flex flex-wrap gap-x-4 text-sm">
              <span>
                <span className="text-[var(--muted)]">출고 약속</span> <b>{w.dueDate ?? "—"}</b>
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-line">
                <span className="text-[var(--muted)]">내용</span> {w.note ?? "없음"}
              </span>
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
