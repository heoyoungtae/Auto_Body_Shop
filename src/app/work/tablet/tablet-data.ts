// 작업장 태블릿·휴대폰 '내 작업' 공용 자료(대표 2026-12-10): 차마다 파츠×작업 칸, 이름 줄, 자리, 현황, 연결 상태.
// 누르는 사람(worker)은 태블릿 = 이 기기에서 고른 이름, 휴대폰 = 로그인한 본인.
import type { Db } from "@/db/client";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { boardJam } from "@/modules/repair/board-jam";
import { PART_TASKS, partRows } from "@/modules/repair/parts-task";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { rscReady } from "@/modules/repair/tablet-rsc";
import { cellState, tabletCounts, tapAction as tapKind, canUnstart, mayTakeover, type TabletCfg } from "@/modules/repair/tablet-rules";
import { can } from "@/modules/auth/permissions";
import { faceReadyIds } from "@/modules/auth/face";
import { reportSummaries } from "@/modules/repair/work-report";
import { rscInfo } from "@/modules/partner/rsc-service";
import { techbayStatus } from "@/modules/partner/service";
import { lockTest, rolesOfUser, tabletBoard, tabletPlaces, tabletWorkers, todayStart, type TabletWorker } from "@/modules/repair/tablet";
import { processLabel, workMinutes } from "@/modules/repair/work-rules";
import { and, count, eq, gte, isNotNull, lt } from "drizzle-orm";
import { repairOrder, repairStatement } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import type { TCar } from "./tablet-screen";

// 시안 열 제목(대표 2026-12-10 시안): 짧게
const SHORT: Record<string, string> = { sheet: "판금", paint: "도장" };

export async function tabletData(db: Db, branchId: string | null | undefined, cfg: TabletCfg, pickWorker: (workers: TabletWorker[]) => Promise<string | null> | string | null, clockedIn?: boolean) {
  const now = new Date();
  const [cars, workers, places, ptCfg, cal, locked] = await Promise.all([
    tabletBoard(db, now, branchId),
    tabletWorkers(db, now),
    tabletPlaces(db, branchId),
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
  const worker = await pickWorker(workers);
  // 출근해야 칸을 누름(설정, 대표 2026-12-10): 출근 안 했거나 퇴근한 사람은 칸이 눌리지 않는다
  const blocked = !!worker && cfg.clockFirst && !(clockedIn ?? workers.some((w) => w.id === worker && w.inToday));
  const boss = false;
  // 이어 받아 끝내기(설정 › 작업장 태블릿, 대표 2026-12-11): 남이 시작한 작업 중 칸을 이 사람이 끝낼 수 있나
  const take = !!worker && mayTakeover(cfg, can({ roles: await rolesOfUser(db, worker) }, "work.assign"));
  // 테크베이 차(관제가 원본): 관제 보내기가 켜진 작업자(관제 계정 있음)만 누름(대표 2026-12-10)
  const rscOk = await rscReady(db, cfg, worker);
  const tasks = PART_TASKS.filter((t) => cars.some((c) => c.cells.some((x) => x.process === t)));
  const jam = ptCfg.jam.on ? boardJam(cars, tasks, ptCfg.jam, now, (a, b) => workMinutes(a, b, ptCfg.hours, (iso) => isBusinessDay(cal, iso))) : null;
  const flat = cars.flatMap((c) => c.cells.filter((x) => (PART_TASKS as string[]).includes(x.process)).map((x) => ({ ...x, locked: (c.rsc && !rscOk) || locked(worker, x.process) })));
  const counts = tabletCounts(flat, worker, todayStart(now));
  const data: TCar[] = cars.map((c) => {
    // 같은 이름 파츠가 여럿이면 관제처럼 '기타 부품 #1·#2'로 줄을 나누고 맡은 요청 글을 붙인다(대표 2026-12-11·12)
    const parts = partRows(c.cells.filter((x) => x.part && (PART_TASKS as string[]).includes(x.process)));
    return {
      id: c.id,
      roId: c.roId,
      plate: c.plateNo,
      report: sums.get(c.roId) ?? null,
      model: c.model,
      colorCode: c.colorCode ?? null,
      due: c.dueDate,
      late: c.late,
      rsc: c.rsc,
      rows: parts.map((p) => ({
        part: p.name,
        tag: p.tag,
        cells: tasks.map((t) => {
          const x = p.cells.find((y) => y.process === t);
          if (!x) return null;
          const lock = (c.rsc && !rscOk) || locked(worker, t);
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
            // 걸린 시간: 작업 중 = 시작부터 지금까지, 끝 = 시작부터 끝까지(대표 2026-12-12 "끝난 것도 걸린 시간"). 시작 없이 끝난 칸(부품 도착 등)은 없음
            mins: x.startedAt && (st === "now" || (st === "done" && x.endedAt)) ? Math.max(0, Math.floor(((st === "done" && x.endedAt ? x.endedAt : now).getTime() - x.startedAt.getTime()) / 60_000)) : null,
            waitMin: jam?.wait.get(x.id) ?? null,
            tap: worker && !blocked ? tapKind(x, worker, { locked: lock, boss, takeover: take }) : "none",
            undo: worker && !blocked ? !lock && canUnstart(x, worker, boss) : false,
          };
        }),
      })),
    };
  });
  // 휴대폰 맨 위 출고 배지(대표 2026-12-12 "당일 출고완료 대수로 바탕색 녹색"): 오늘 날짜·오늘 출고 끝낸 차 수
  const day = seoulDate(now);
  const start = new Date(`${day}T00:00:00+09:00`);
  const [done] = await db
    .select({ n: count() })
    .from(repairStatement)
    .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
    .where(and(isNotNull(repairStatement.deliveredAt), gte(repairStatement.deliveredAt, start), lt(repairStatement.deliveredAt, new Date(start.getTime() + 86400000)), branchId ? eq(repairOrder.branchId, branchId) : undefined));
  return {
    cars: data,
    out: { day, done: Number(done?.n ?? 0) },
    tasks: tasks.map((t) => ({ key: t, label: SHORT[t] ?? processLabel(t), level: jam?.byTask[t]?.level ?? null })),
    links,
    blocked,
    workers,
    worker,
    places,
    zones: cfg.zones,
    counts,
    idleMin: cfg.idleMin,
    verify: cfg.verify,
    faceFails: cfg.faceFails,
    faceCamOn: cfg.faceCamOn,
    // 얼굴로 확인할 사람(동의·등록함). 나머지는 PIN
    faceIds: cfg.verify === "face" ? [...(await faceReadyIds(db, workers.map((w) => w.id)))] : [],
    fullscreen: cfg.fullscreen,
  };
}
