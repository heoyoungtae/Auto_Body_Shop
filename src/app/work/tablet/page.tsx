// 작업장 태블릿(대표 2026-12-10, 설정 › 작업장 태블릿에서 켬. 처음엔 꺼짐).
// 화면 전체를 덮는다(전체 화면이 기본). 맨 위 이름 줄에서 작업자를 고르고, 차마다 한 줄의 파츠×작업 칸을 누른다.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { can } from "@/modules/auth/permissions";
import { boardJam } from "@/modules/repair/board-jam";
import { PART_TASKS, partOrder } from "@/modules/repair/parts-task";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { cellState, tabletCounts, tapAction as tapKind, canUnstart } from "@/modules/repair/tablet-rules";
import { reportSummaries } from "@/modules/repair/work-report";
import { rscInfo } from "@/modules/partner/rsc-service";
import { techbayStatus } from "@/modules/partner/service";
import { loadTablet, lockTest, tabletAllowed, tabletBoard, tabletPlaces, tabletWorkers, todayStart } from "@/modules/repair/tablet";
import { processLabel, workMinutes } from "@/modules/repair/work-rules";
import { requireUser } from "../../_lib/session";
import { PageTitle } from "../../_ui";
import { TabletScreen, type TCar } from "./tablet-screen";

export const dynamic = "force-dynamic";
// 시안 열 제목(대표 2026-12-10 시안): 짧게
const SHORT: Record<string, string> = { sheet: "판금", paint: "도장" };
export const metadata: Metadata = { title: "작업장 태블릿", manifest: "/work/tablet/app.webmanifest" };

export default async function TabletPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const cfg = await loadTablet(db);
  if (!tabletAllowed(cfg, user))
    return (
      <>
        <PageTitle help="work.tablet">작업장 태블릿</PageTitle>
        <p className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
          {cfg.on ? "이 계정은 작업장 태블릿으로 쓰지 않습니다. " : "작업장 태블릿이 꺼져 있습니다. "}
          {can(user, "settings.edit") ? (
            <Link href="/settings/tablet" className="text-[var(--accent)] hover:underline">
              설정 › 작업장 태블릿
            </Link>
          ) : (
            "대표에게 설정 › 작업장 태블릿을 부탁하세요"
          )}
        </p>
      </>
    );
  const now = new Date();
  const [cars, workers, places, ptCfg, cal, locked] = await Promise.all([
    tabletBoard(db, now, user.viewBranchId),
    tabletWorkers(db, now),
    tabletPlaces(db, user.viewBranchId),
    loadPartsTask(db),
    loadShopCalendar(db),
    lockTest(db),
  ]);
  const [sums, rsc, sp] = await Promise.all([reportSummaries(db, [...new Set(cars.map((c) => c.roId))]), rscInfo(db), techbayStatus(db).catch(() => null)]);
  // 연결 상태(시안: 초록 = 정상, 빨강 = 끊김)
  const links = {
    sp: !!sp?.connected,
    // 관제: 비밀번호 있고 잠금 없고, 마지막 성공이 마지막 실패보다 나중(실패 글 앞머리 = 시각)
    rsc: !!rsc.hasPassword && !rsc.loginBlock && !!rsc.lastOk && (!rsc.lastError || rsc.lastOk >= rsc.lastError.split(" ")[0]),
  };
  // 고른 이름(이 기기 쿠키, 설정 '이름 풀림' 분이 지나면 풀림)
  const [wid, wat] = ((await cookies()).get("tablet_who")?.value ?? "").split(".");
  const worker = wid && wat && Date.now() - Number(wat) <= cfg.idleMin * 60_000 && workers.some((w) => w.id === wid) ? wid : null;
  const boss = false;
  const tasks = PART_TASKS.filter((t) => cars.some((c) => c.cells.some((x) => x.process === t)));
  const jam = ptCfg.jam.on ? boardJam(cars, tasks, ptCfg.jam, now, (a, b) => workMinutes(a, b, ptCfg.hours, (iso) => isBusinessDay(cal, iso))) : null;
  const flat = cars.flatMap((c) => c.cells.filter((x) => (PART_TASKS as string[]).includes(x.process)).map((x) => ({ ...x, locked: c.rsc || locked(worker, x.process) })));
  const counts = tabletCounts(flat, worker, todayStart(now));
  const data: TCar[] = cars.map((c) => {
    const parts = [...new Set(c.cells.filter((x) => x.part && (PART_TASKS as string[]).includes(x.process)).map((x) => x.part!))].sort((a, b) => partOrder(a) - partOrder(b));
    return {
      id: c.id,
      roId: c.roId,
      plate: c.plateNo,
      report: sums.get(c.roId) ?? null,
      model: c.model,
      due: c.dueDate,
      late: c.late,
      rsc: c.rsc,
      rows: parts.map((p) => ({
        part: p,
        cells: tasks.map((t) => {
          const x = c.cells.find((y) => y.part === p && y.process === t);
          if (!x) return null;
          const lock = c.rsc || locked(worker, t);
          const st = cellState(x);
          return {
            id: x.id,
            process: t,
            state: st,
            locked: lock,
            rsc: c.rsc,
            who: st === "done" ? (x.endedName ?? x.assigneeName) : x.assigneeName,
            mine: !!worker && (st === "done" ? (x.endedBy ?? x.assignee) : x.assignee) === worker,
            place: x.workplace,
            placeId: x.workplaceId,
            mins: st === "now" && x.startedAt ? Math.floor((now.getTime() - x.startedAt.getTime()) / 60_000) : null,
            waitMin: jam?.wait.get(x.id) ?? null,
            tap: worker ? tapKind(x, worker, { locked: lock, boss }) : "none",
            undo: worker ? !lock && canUnstart(x, worker, boss) : false,
          };
        }),
      })),
    };
  });
  return (
    <TabletScreen
      help="work.tablet"
      cars={data}
      tasks={tasks.map((t) => ({ key: t, label: SHORT[t] ?? processLabel(t), level: jam?.byTask[t]?.level ?? null }))}
      links={links}
      workers={workers}
      worker={worker}
      places={places}
      zones={cfg.zones}
      counts={counts}
      idleMin={cfg.idleMin}
      pinAsk={cfg.pinAsk}
      fullscreen={cfg.fullscreen}
      notice={q.notice ?? null}
      error={q.error ?? null}
    />
  );
}
