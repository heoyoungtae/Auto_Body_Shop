// 작업장 태블릿·휴대폰 '내 작업' 공용 자료(대표 2026-12-10): 차마다 파츠×작업 칸, 이름 줄, 자리, 현황, 연결 상태.
// 누르는 사람(worker)은 태블릿 = 이 기기에서 고른 이름, 휴대폰 = 로그인한 본인.
import type { Db } from "@/db/client";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { boardJam } from "@/modules/repair/board-jam";
import { CAR_TASKS, PART_TASKS, partRows } from "@/modules/repair/parts-task";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { rscReady } from "@/modules/repair/tablet-rsc";
import { cellState, tabletCounts, tapAction as tapKind, canUnstart, clockExempt, mayFinishFor, mayTakeover, type TabletCfg } from "@/modules/repair/tablet-rules";
import { can } from "@/modules/auth/permissions";
import { faceReadyIds } from "@/modules/auth/face";
import { reportSummaries } from "@/modules/repair/work-report";
import { rscInfo } from "@/modules/partner/rsc-service";
import { techbayStatus } from "@/modules/partner/service";
import { lockTest, rolesOfUser, tabletBoard, tabletPlaces, tabletWorkers, todayStart, type TabletWorker } from "@/modules/repair/tablet";
import { processLabel, type Process } from "@/modules/repair/work-rules";
import { todayFlow } from "@/modules/repair/board-today";
import { cellMinutes } from "@/modules/repair/cell-minutes";
import { loadAppLook } from "@/modules/platform/app-look";
import type { TCar } from "./tablet-screen";

/** 차 단위 작업을 둘 열(그 작업을 하는 때): 외주 = 판금(밖에 맡기는 판금·도장), 보정·재작업 = 장착(마지막) */
const CAR_TASK_COL: Record<string, Process> = { outsource: "sheet", calibrate: "assemble", rework: "assemble" };

// 시안 열 제목(대표 2026-12-10 시안): 짧게
const SHORT: Record<string, string> = { sheet: "판금", paint: "도장", outsource: "외주", calibrate: "보정", rework: "재작업" };

export async function tabletData(db: Db, branchId: string | null | undefined, cfg: TabletCfg, pickWorker: (workers: TabletWorker[]) => Promise<string | null> | string | null, clockedIn?: boolean, opts: { carTasks?: boolean | "row" } = {}) {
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
  const roles = worker ? await rolesOfUser(db, worker) : [];
  // 대표는 출근을 찍지 않는다(대표 2026-12-14 대신 끝냄)
  const blocked = !!worker && cfg.clockFirst && !clockExempt(roles) && !(clockedIn ?? workers.some((w) => w.id === worker && w.inToday));
  // tapKind 의 boss 는 남의 칸 시작을 막는 데 쓰지 않으므로 false 그대로. 길게 누르기(되돌리기)는 공장장·대표가 남의 칸도(대표 2026-12-14 길게 누르기 고침)
  const boss = false;
  const undoBoss = !!worker && can({ roles }, "work.assign");
  // 이어 받아 끝내기(설정 › 작업장 태블릿, 대표 2026-12-11): 남이 시작한 작업 중 칸을 이 사람이 이어서 하나(cont)·대신 끝내나(finishFor).
  // 대신 끝냄은 역량표와 상관없이, 대표는 설정과도 상관없이(대표 2026-12-14)
  const cont = !!worker && mayTakeover(cfg, can({ roles }, "work.assign"));
  const finishFor = !!worker && mayFinishFor(cfg, roles, can({ roles }, "work.assign"));
  // 테크베이 차(관제가 원본): 관제 보내기가 켜진 작업자(관제 계정 있음)만 누름(대표 2026-12-10)
  const rscOk = await rscReady(db, cfg, worker);
  // 사무실 작업 공정 보드(대표 2026-12-16 "규칙은 태블릿과 동일"): 차 단위 작업(외주·보정·재작업)도 '차 전체' 줄로 함께
  const set: string[] = opts.carTasks ? [...PART_TASKS, ...CAR_TASKS] : PART_TASKS;
  const tasks = (set as typeof PART_TASKS).filter((t) => cars.some((c) => c.cells.some((x) => x.process === t)));
  const jam = ptCfg.jam.on ? boardJam(cars, tasks, ptCfg.jam, now) : null;
  // 차체 탈거·장착 자동 칸은 누구의 작업 중·대기에도 세지 않는다(대표 2026-12-22)
  const flat = cars.flatMap((c) => c.cells.filter((x) => set.includes(x.process) && !x.auto).map((x) => ({ ...x, locked: (c.rsc && !rscOk) || locked(worker, x.process) })));
  const counts = tabletCounts(flat, worker, todayStart(now));
  // 칸 시간 = 작업 시간(대표 2026-12-17): 그 작업자 출퇴근 안에서 휴게·휴일 뺀 시간. 끝난 칸은 저장한 값
  const mins = await cellMinutes(db, cars.flatMap((c) => c.cells), ptCfg.hours, (iso) => isBusinessDay(cal, iso), now);
  const data: TCar[] = cars.map((c) => {
    // 같은 이름 파츠가 여럿이면 관제처럼 '기타 부품 #1·#2'로 줄을 나누고 맡은 요청 글을 붙인다(대표 2026-12-11·12)
    const parts = partRows(c.cells.filter((x) => (x.part || opts.carTasks) && set.includes(x.process)));
    // 상품화 완료된 차는 칸을 누르지 못한다(대표 2026-12-16 "기능 비활성"): 누르기·길게 누르기 모두 없음
    const spDone = !!sums.get(c.roId)?.done;
    return {
      id: c.id,
      roId: c.roId,
      plate: c.plateNo,
      report: sums.get(c.roId) ?? null,
      model: c.model,
      colorCode: c.colorCode ?? null,
      due: c.dueDate,
      late: c.late,
      checkWait: !!c.checkWait,
      rsc: c.rsc,
      rows: parts.map((p) => ({
        part: p.name,
        tag: p.tag,
        cells: tasks.map((t) => {
          const x = p.cells.find((y) => y.process === t);
          if (!x) return null;
          // 잠금 두 가지: 관제(테크베이 차인데 관제 보내기가 안 됨) = 아무것도 못 누름 / 역량(역량표 혼자 맡는 단계 미만) = 시작·이어서 작업만 막음
          // 앱만 칸은 관제로 보내지 않으니 관제 잠금 없음
          const lockRsc = c.rsc && !rscOk && !x.rscLocal;
          const skill = !lockRsc && locked(worker, t);
          const st = cellState(x);
          // 남의 작업 중 칸은 늘 누구에게나 열어 둔다(대표 2026-12-14 "작업 중인 칸은 늘 모두에게 잠금 해제"): 누르면 두 단추 창.
          // 이어서 작업 = 내가 그 작업을 함 → 설정 허락·역량·내 관제 계정. 대신 끝냄 = 역량·내 관제 계정과 상관없이(내 계정이 없거나 거절되면 회사 관제 계정으로)
          const other = st === "now" && t !== "parts" && !!x.assignee && x.assignee !== worker;
          const lock = other ? false : lockRsc || skill;
          const contWhy = !other ? null : !cont ? "set" : skill ? "skill" : lockRsc ? "rsc" : null;
          const forWhy: "set" | null = !other ? null : !finishFor ? "set" : null;
          // 역량 밖 칸도 내가 작업 중인 칸은 끝, 남의 작업 중 칸은 대신 끝냄(대표 2026-12-14 "대신 끝내기는 역량과 상관없이"). 새로 시작만 막는다
          // 차체 탈거·장착 자동 칸(대표 2026-12-22): 누르기·길게 누르기 없음, '자동' 글자
          if (x.auto)
            return { id: x.id, process: t, state: st, locked: false, lockRsc: false, skill: false, rsc: c.rsc, auto: true, label: "자동", who: st === "done" ? (x.endedName ?? x.assigneeName) : x.assigneeName, mine: false, place: x.workplace, placeId: x.workplaceId, mins: null, waitMin: null, tap: "none" as const, mark: x.mark ?? null, rscOnly: false, undo: false };
          const k = !worker || blocked ? "none" : other ? "takeover" : tapKind(x, worker, { locked: lockRsc, boss, takeover: finishFor });
          return {
            id: x.id,
            process: t,
            state: st,
            locked: lock,
            lockRsc: other ? false : lockRsc,
            skill: other ? false : skill,
            ...(other ? { contWhy, forWhy } : {}),
            rsc: c.rsc,
            who: st === "done" ? (x.endedName ?? x.assigneeName) : x.assigneeName,
            mine: !!worker && (st === "done" ? (x.endedBy ?? x.assignee) : x.assignee) === worker,
            place: x.workplace,
            placeId: x.workplaceId,
            // 작업 시간: 작업 중 = 지금까지, 끝 = 끝낼 때 저장한 값(대표 2026-12-12 "끝난 것도 걸린 시간", 2026-12-17 "작업시간으로 표시").
            // 근무시간 기준(그 작업자 출퇴근 안, 휴게·휴일 뺌). 시작 없이 끝난 칸(부품 도착 등)은 없음
            mins: x.startedAt && (st === "now" || (st === "done" && x.endedAt)) ? (mins.get(x.id) ?? null) : null,
            waitMin: jam?.wait.get(x.id) ?? null,
            tap: spDone || (skill && k === "start") ? "none" : k,
            // 앱만(우리 앱에만 있음, 관제로 안 보냄)·관제만(우리 견적으론 안 생길 칸) 표시(대표 2026-12-14)
            mark: x.mark ?? null,
            rscOnly: !!x.rscOnly,
            undo: worker && !blocked && !spDone ? !lockRsc && (undoBoss || cfg.undoWorker) && canUnstart(x, worker, undoBoss, c.rsc) : false,
          };
        }),
      })),
    };
  });
  // 차 단위 작업을 열로 늘리지 않고 '차 전체' 줄 안에(칸에 작업 이름, 시안 B 2026-12-16)
  let cols: Process[] = tasks;
  if (opts.carTasks === "row") {
    const carIdx = tasks.flatMap((t, i) => ((CAR_TASKS as string[]).includes(t) ? [i] : []));
    if (carIdx.length) {
      const keepIdx = tasks.flatMap((t, i) => (carIdx.includes(i) ? [] : [i]));
      for (const car of data)
        car.rows = car.rows
          .map((r) => {
            const extra = carIdx.flatMap((i) => (r.cells[i] ? [{ ...r.cells[i]!, label: SHORT[r.cells[i]!.process] ?? processLabel(r.cells[i]!.process) }] : []));
            const base = keepIdx.map((i) => r.cells[i]);
            if (!extra.length) return { ...r, cells: base };
            // 하는 때에 맞는 열에(대표 2026-12-16 '진행'): 외주 = 판금 열, 보정·재작업 = 장착 열. 자리가 차 있으면 가까운 빈 칸(오른쪽 먼저)
            const out = base.slice();
            for (const x of extra) {
              const want = Math.max(0, keepIdx.findIndex((i) => tasks[i] === CAR_TASK_COL[x.process]));
              const order = [want, ...out.flatMap((_, d) => (d ? [want + d, want - d] : []))].filter((i) => i >= 0 && i < out.length);
              const at = order.find((i) => !out[i]);
              if (at != null) out[at] = x;
            }
            return { ...r, cells: out };
          })
          .filter((r) => r.cells.some(Boolean));
      cols = keepIdx.map((i) => tasks[i]);
    }
  }
  // 휴대폰 맨 위 출고 배지(대표 2026-12-12 "당일 출고완료 대수로 바탕색 녹색"): 오늘 날짜·오늘 출고 끝낸 차 수
  const [flow, look] = await Promise.all([todayFlow(db, now, branchId), loadAppLook(db)]);
  return {
    cars: data,
    out: { day: flow.day, done: flow.out, in: flow.in, ready: flow.ready },
    live: look.live,
    tasks: cols.map((t) => ({ key: t, label: SHORT[t] ?? processLabel(t), level: jam?.byTask[t]?.level ?? null })),
    links,
    blocked,
    take: { cont, finishFor },
    // 앞 공정 기준(설정 › 작업·검사 기준, 대표 2026-12-14)
    ahead: ptCfg.ahead,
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
