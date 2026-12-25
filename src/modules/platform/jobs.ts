// 주기 작업 — 앱 설계서 8.6. jobs 컨테이너가 정해진 시각에 /api/jobs/<이름> 을 부른다.
// 같은 작업·같은 날은 한 번만 돈다(두 번 불려도 알림이 겹치지 않게).
import { and, eq, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRun, session } from "@/db/schema";
import { seoulDate } from "./time";
import {
  notifyDueConsults,
  purgeUnconsented,
  sendReminders,
} from "@/modules/customer/service";
import { equipmentDailyAlerts } from "@/modules/equipment/service";
import { ncDailyAlerts } from "@/modules/quality/nc";
import { redTagDailyAlerts } from "@/modules/equipment/suggestion";
import { csDailyAlerts } from "@/modules/cs/service";
import { syncNextMinWage } from "@/modules/staff/min-wage";
import { instructionDailyAlerts } from "@/modules/task/service";
import { stockDailyAlerts } from "@/modules/purchase/stock";
import { scheduleDailyAlerts } from "@/modules/schedule/service";
import { syncHolidays } from "./holidays";
import { ntsMonthly } from "./biz-reg";
import { supplierNtsDaily } from "@/modules/purchase/supplier-nts";
import { candidateReminders, checkLaws } from "@/modules/money/law-watch";
import { legalDailyAlerts } from "@/modules/quality/legal";
import { corrDailyAlerts } from "@/modules/quality/corr";
import { envDailyAlerts } from "@/modules/safety/environment";
import { goalDailyJob } from "@/modules/quality/goals";
import { trainingDailyAlerts } from "@/modules/staff/elearning";
import { carbookAlertsJob, carbookIdleJob } from "@/modules/carbook/records";
import { noticeNotifyJob } from "@/modules/site/content";
import { digestNotices } from "./staff-push";
import { leavePromoteDaily } from "@/modules/staff/leave-promote";
import { autoCloseDays } from "@/modules/money/close";
import { virusSweep } from "./virus-sweep";
import { billDailyJob } from "@/modules/money/bill-draft";
import { competencyRscDaily } from "@/modules/staff/competency-rsc";

export type JobResult = {
  job: string;
  status: "done" | "skipped" | "failed";
  message?: string;
};

type JobFn = (db: Db, today: string, now: Date) => Promise<string>;

/** 작업 목록. 1차부터 윤활·예방정비·일상점검 누락·설문 같은 작업을 여기에 더한다 */
export const JOBS: Record<string, JobFn> = {
  daily: async (db, _today, now) => {
    const removed = await db
      .delete(session)
      .where(lt(session.expiresAt, now))
      .returning({ t: session.tokenHash });
    const due = await notifyDueConsults(db, now);
    const purged = await purgeUnconsented(db, now);
    const equip = await equipmentDailyAlerts(db, now);
    const ncRw = await (await import("@/modules/quality/nc-rework")).reworkNcSweep(db, now);
    const nc = await ncDailyAlerts(db, now);
    const cs = await csDailyAlerts(db, now);
    const wage = await syncNextMinWage(db, now);
    const wi = await instructionDailyAlerts(db, now);
    const stock = await stockDailyAlerts(db, now);
    const sch = await scheduleDailyAlerts(db, now);
    const hol = await syncHolidays(db, now);
    const legal = await legalDailyAlerts(db, now);
    const env = await envDailyAlerts(db, now);
    const goal = await goalDailyJob(db, now);
    const tr = await trainingDailyAlerts(db, now);
    const law = await checkLaws(db, now);
    const lawRemind = await candidateReminders(db, now);
    const nts = await ntsMonthly(db, now);
    const supNts = await supplierNtsDaily(db, now);
    const cbIdle = await carbookIdleJob(db, now);
    const corr = await corrDailyAlerts(db, now);
    const dayClose = await autoCloseDays(db, now);
    const lp = await leavePromoteDaily(db, now);
    const redTag = await redTagDailyAlerts(db, now);
    const bills = await billDailyJob(db, now);
    const comp = await competencyRscDaily(db, now);
    return `만료 세션 ${removed.length}건 정리 · ${due} · ${purged} · ${equip} · 재접수 부적합 소급 ${ncRw.made}장 · ${nc} · ${cs} · ${wage.message} · ${wi} · ${stock} · ${sch} · ${hol.message} · ${legal} · ${env} · ${goal} · ${tr} · ${law.message} · ${lawRemind} · ${nts} · ${supNts} · ${cbIdle} · ${corr} · ${dayClose} · ${lp} · ${redTag} · ${bills} · ${comp}`;
  },
  /** 매일 16:00: 내일 입고 예약 전날 안내(STD-01 7단계), 내 차 수첩 알림(정기검사·보증·소모품·보험), 오늘부터 게시하는 홈페이지 공지 알림 */
  /** 12:00·17:00: 급하지 않은 알림 묶음(간소화 simple.notice_digest, 꺼져 있으면 아무것도 안 함) */
  digest_noon: async (db, _today, now) => digestNotices(db, "noon", now),
  digest_eve: async (db, _today, now) => digestNotices(db, "eve", now),
  /** 매일 04:30: 법령 개정 확인·근거 조문 받기(법제처 Open API). 못 돌았으면 07:00 daily 가 한 번 더 한다 */
  law_watch: async (db, _today, now) => (await checkLaws(db, now)).message,
  /** 매일 03:00: 새 파일 바이러스 검사, 일요일은 전체 다시 검사(백신이 있는 미니 PC 만) */
  virus_scan: async (db, _today, now) => virusSweep(db, now),
  /** 매일 설정 › 서버 '약속 점검'에서 정한 시각(promiseCheckTick): 약속 점검(늘 지켜져야 할 약속에 어긋난 것 모으기, 새로 생기면 개발자 Q&A 로 자동으로 묻기) */
  promise_check: async (db, _today, now) => (await import("./promise-check")).runPromiseCheck(db, now),
  reminders: async (db, _today, now) => `${await sendReminders(db, now)} · ${await carbookAlertsJob(db, now)} · ${await noticeNotifyJob(db, now)}`,
};

export async function runJob(
  db: Db,
  job: string,
  now = new Date(),
): Promise<JobResult> {
  const fn = JOBS[job];
  if (!fn) return { job, status: "failed", message: "알 수 없는 작업" };
  const today = seoulDate(now);
  const claimed = await db
    .insert(jobRun)
    .values({ job, runDate: today })
    .onConflictDoNothing()
    .returning({ id: jobRun.id });
  if (!claimed.length)
    return { job, status: "skipped", message: "오늘 이미 실행함" };
  try {
    const message = await fn(db, today, now);
    await db
      .update(jobRun)
      .set({ finishedAt: new Date(), ok: true, message })
      .where(eq(jobRun.id, claimed[0].id));
    return { job, status: "done", message };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db
      .update(jobRun)
      .set({ finishedAt: new Date(), ok: false, message })
      .where(eq(jobRun.id, claimed[0].id));
    return { job, status: "failed", message };
  }
}

export async function recentRuns(db: Db, job: string) {
  return db
    .select()
    .from(jobRun)
    .where(and(eq(jobRun.job, job)))
    .orderBy(jobRun.runDate)
    .limit(30);
}
