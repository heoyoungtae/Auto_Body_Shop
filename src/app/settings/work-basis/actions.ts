"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import {
  isWorkReset,
  saveGroups,
  saveWpKinds,
  moveInspectItem,
  removeInspectItem,
  resetWorkBasis,
  revertWorkBasis,
  saveInspectItem,
  saveIntakeLists,
  saveProcCfg,
  toggleInspectItem,
  PROCESS_KEYS,
} from "@/modules/repair/work-basis-store";
import {
  loadPartsTask,
  learnNow,
  savePartsTask,
} from "@/modules/repair/parts-task-store";
import { PART_TASKS, RSC_PARTS, SMALL_WORDS, tasksOf } from "@/modules/repair/parts-task";
import { convertAll, revertAll } from "@/modules/repair/parts-convert";
import {
  errorUrl,
  noticeUrl,
  requireUser,
  userMessage,
} from "../../_lib/session";

const BACK = "/settings/work-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** 저장하고 같은 탭으로 돌아간다 */
async function run(
  tab: string,
  fn: () => Promise<unknown>,
  done: string,
  anchor = "",
) {
  const back = tab ? `${BACK}?tab=${tab}` : BACK;
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, done) + anchor);
}

export async function saveProcAction(form: FormData) {
  const user = await requireUser();
  const p = s(form, "process");
  await run(
    "",
    async () =>
      saveProcCfg(await getDb(), user, p, {
        checks: s(form, "checks"),
        photo: s(form, "photo") === "1",
        std: s(form, "std"),
      }),
    "저장했습니다. 다음에 끝내는 공정부터 이 자주 검사·사진 기준을 씁니다(이미 끝낸 공정 기록은 그대로)",
    `#proc-${p}`,
  );
}

export async function saveInspectAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key") || undefined;
  await run(
    "inspect",
    async () =>
      saveInspectItem(await getDb(), user, {
        key,
        group: s(form, "group"),
        label: s(form, "label"),
        method: s(form, "method"),
        pass: s(form, "pass"),
        need: form.getAll("need").map(String),
      }),
    key
      ? "검사 항목을 고쳤습니다. 다음 최종 검사부터 씁니다"
      : "검사 항목을 더했습니다. 다음 최종 검사부터 나옵니다",
  );
}

export async function inspectRowAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key");
  const intent = s(form, "intent");
  await run(
    "inspect",
    async () => {
      const db = await getDb();
      if (intent === "toggle") return toggleInspectItem(db, user, key);
      if (intent === "remove") return removeInspectItem(db, user, key);
      if (intent === "up" || intent === "down")
        return moveInspectItem(db, user, key, intent);
    },
    intent === "remove"
      ? "검사 항목을 지웠습니다(이력에서 되돌릴 수 있음)"
      : "저장했습니다",
  );
}

export async function saveIntakeAction(form: FormData) {
  const user = await requireUser();
  await run(
    "intake",
    async () =>
      saveIntakeLists(await getDb(), user, {
        bodyNotes: s(form, "bodyNotes"),
        devices: s(form, "devices"),
      }),
    "입고 점검 목록을 저장했습니다. 다음 입고 점검부터 이 목록이 나옵니다(이미 체크한 값은 그대로)",
  );
}

export async function saveGroupsAction(form: FormData) {
  const user = await requireUser();
  const labels: Record<string, string> = {};
  const map: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    if (k.startsWith("label_")) labels[k.slice(6)] = String(v);
    if (k.startsWith("g_")) map[k.slice(2)] = String(v);
  }
  await run(
    "groups",
    async () => saveGroups(await getDb(), user, { labels, map }),
    "공정 묶음을 저장했습니다. 진행 중인 작업 지시서에도 바로 이 묶음으로 보입니다",
  );
}

export async function saveWpKindsAction(form: FormData) {
  const user = await requireUser();
  const input: Record<string, string[]> = {};
  for (const p of PROCESS_KEYS)
    input[p] = [0, 1, 2].map((i) => s(form, `k_${p}_${i}`)).filter(Boolean);
  await run(
    "wpkinds",
    async () => saveWpKinds(await getDb(), user, input),
    "공정별 작업장을 저장했습니다. 다음에 만드는 작업 지시서·시작하는 공정부터 씁니다(이미 정해진 작업장은 그대로)",
  );
}

export async function resetWorkAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab =
    w === "inspect"
      ? "inspect"
      : w === "intake"
        ? "intake"
        : w === "groups"
          ? "groups"
          : w === "wpKinds"
            ? "wpkinds"
            : "";
  await run(
    tab,
    async () => {
      if (!isWorkReset(w)) throw new Error("bad");
      return resetWorkBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertWorkAction(form: FormData) {
  const user = await requireUser();
  await run(
    "history",
    async () => revertWorkBasis(await getDb(), user, s(form, "at")),
    "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)",
  );
}

// 파츠×작업(대표 2026-12-05)
export async function savePartsTaskAction(form: FormData) {
  const user = await requireUser();
  await run(
    "parts",
    async () => {
      const db = await getDb();
      const cur = await loadPartsTask(db);
      const bare = { ...cur, parts: {}, tasks: {} };
      const parts: Record<string, string> = {};
      const tasks: Record<string, string[]> = {};
      for (const [k, v] of form.entries())
        if (k.startsWith("p_") && String(v)) parts[k.slice(2)] = String(v);
      for (const part of RSC_PARTS)
        for (const kind of ["detach", "part", "sheet", "paint"] as const) {
          const got = form.getAll(`t_${part}|${kind}`).map(String);
          const base = tasksOf(part, kind, bare).tasks;
          // 학습·규칙과 같으면 고친 값으로 두지 않는다(학습을 계속 따라감)
          if (
            got.length &&
            (got.length !== base.length ||
              got.some((t) => !(base as string[]).includes(t)))
          )
            tasks[`${part}|${kind}`] = got;
        }
      const n = (k: string, d: number) =>
        s(form, k) === "" ? d : Number(s(form, k));
      return savePartsTask(db, user, {
        parts,
        tasks,
        minSamples: n("minSamples", cur.minSamples),
        taskShare: n("taskShare", cur.taskShare),
        claimAlertHours: n("claimAlertHours", cur.claimAlertHours),
        allDetach: form.has("allDetach") ? s(form, "allDetach") !== "0" : cur.allDetach,
        exPaintOnly: form.has("exPaintOnly") ? s(form, "exPaintOnly") !== "0" : cur.exPaintOnly,
        ownParts: form.has("ownParts") ? s(form, "ownParts") !== "0" : cur.ownParts,
        bodyAuto: form.has("bodyAutoOn") ? { on: s(form, "bodyAutoOn") !== "0", send: s(form, "bodyAutoSend") !== "0" } : cur.bodyAuto,
        notBumper: form.has("notBumper") ? s(form, "notBumper").split(/[,\s·]+/).map((w) => w.trim()).filter(Boolean) : cur.notBumper,
        sheetOnly: form.has("sheetOnly") ? s(form, "sheetOnly").split(/[,·]+/).map((w) => w.replace(/\s+/g, "")).filter(Boolean) : cur.sheetOnly,
        appOnly: form.has("appOnly") ? s(form, "appOnly") !== "0" : cur.appOnly,
        rscOnlyMark: form.has("rscOnlyMark") ? s(form, "rscOnlyMark") !== "0" : cur.rscOnlyMark,
        panelBody: form.has("panelBody") ? s(form, "panelBody") !== "0" : cur.panelBody,
        useLearned: form.has("useLearned") ? s(form, "useLearned") === "1" : cur.useLearned,
        detachKinds: form.has("detachKinds") ? (s(form, "detachKinds").split(",").filter((k) => k === "detach" || k === "part") as ("detach" | "part")[]) : cur.detachKinds,
        stats: form.has("stat_common")
          ? { common: s(form, "stat_common") !== "0", rscOnly: s(form, "stat_rscOnly") !== "0" }
          : cur.stats,
        cellCheck: form.has("ccForm")
          ? {
              band: s(form, "ccBand") !== "0",
              notify: form.getAll("ccNotify").map(String),
              everyMin: n("ccEvery", cur.cellCheck.everyMin),
              missing: form.getAll("ccItems").map(String).includes("missing"),
              extra: form.getAll("ccItems").map(String).includes("extra"),
              startedExtra: form.getAll("ccItems").map(String).includes("startedExtra"),
              keep: s(form, "ccKeep").split(/[,\n]/).map((x) => x.replace(/\s+/g, "")).filter(Boolean),
            }
          : cur.cellCheck,
        jam: form.has("jamOn")
          ? {
              on: s(form, "jamOn") !== "0",
              warnMin: n("jamWarnMin", cur.jam.warnMin),
              jamMin: n("jamJamMin", cur.jam.jamMin),
              warnCells: n("jamWarnCells", cur.jam.warnCells),
              jamCells: n("jamJamCells", cur.jam.jamCells),
            }
          : cur.jam,
        // 앞 공정 기준(대표 2026-12-14): 칸마다 체크 = 그 공정을 시작하려면 끝나 있어야 할 앞 공정
        ahead: form.has("aheadForm")
          ? {
              on: s(form, "aheadOn") !== "0",
              need: Object.fromEntries(PART_TASKS.map((p) => [p, PART_TASKS.filter((x) => form.getAll(`ahead_${p}`).map(String).includes(x))])),
              unstarted: s(form, "aheadUnstarted") === "warn" ? "warn" : "block",
              started: s(form, "aheadStarted") === "block" ? "block" : s(form, "aheadStarted") === "warn" ? "warn" : "ask",
              bodyDetach: s(form, "aheadBodyDetach") === "1",
            }
          : cur.ahead,
        small: form.has("small_catch")
          ? Object.fromEntries([...Object.keys(SMALL_WORDS), "not"].map((k) => [k, s(form, `small_${k}`).split(/[,·\n]/).map((w) => w.trim()).filter(Boolean)]))
          : cur.small,
        hours: form.has("hoursOn")
          ? {
              on: s(form, "hoursOn") !== "0",
              start: s(form, "hoursStart") || cur.hours.start,
              end: s(form, "hoursEnd") || cur.hours.end,
              breakStart: s(form, "breakStart"),
              breakEnd: s(form, "breakEnd"),
              amStart: s(form, "amStart"),
              amEnd: s(form, "amEnd"),
              pmStart: s(form, "pmStart"),
              pmEnd: s(form, "pmEnd"),
              dinnerStart: s(form, "dinnerStart"),
              dinnerEnd: s(form, "dinnerEnd"),
              holidayWork: s(form, "holidayWork") === "approved" ? "approved" : "schedule",
              offDayPay: (["holiday", "overtime"] as const).find((v) => v === s(form, "offDayPay")) ?? "base",
              offDayPayV: 2,
              otOrderFull: s(form, "otOrderFull") !== "0",
            }
          : cur.hours,
      });
    },
    "파츠×작업 짝을 저장했습니다. 다음에 만드는 작업 지시서부터 씁니다",
  );
}

export async function learnPartsAction() {
  const user = await requireUser();
  await run(
    "parts",
    async () => learnNow(await getDb(), user),
    "관제 기록으로 학습했습니다",
  );
}

export async function convertPartsAction() {
  const user = await requireUser();
  await run(
    "parts",
    async () => convertAll(await getDb(), user),
    "새 기준으로 소급했습니다. 옛 공정 줄은 백업해 두었습니다",
  );
}

/** 지난 규칙으로 지워진 우리 칸 되살리기(앱만, 대표 2026-12-14) */
export async function restoreCellsAction() {
  const user = await requireUser();
  const { restoreRuleCells } = await import("@/modules/repair/parts-task-store");
  await run(
    "parts",
    async () => {
      await restoreRuleCells(await getDb(), user);
    },
    "앱만 칸을 지금 규칙에 맞췄습니다",
  );
}

export async function revertPartsAction() {
  const user = await requireUser();
  await run(
    "parts",
    async () => revertAll(await getDb(), user),
    "이전 방식으로 되돌렸습니다. '파츠×작업 공정'을 껐습니다",
  );
}

/** 수리 없이 출고: 까닭 목록·다시 왔을 때 알리는 날수(대표 2026-12-10) */
export async function saveNoRepairAction(form: FormData) {
  const user = await requireUser();
  const { saveNoRepairConfig } = await import("@/modules/repair/no-repair");
  await run(
    "norepair",
    async () =>
      saveNoRepairConfig(await getDb(), user, {
        reasons: s(form, "reasons").split(/[,，\n]/),
        recentDays: Number(s(form, "recentDays")),
      }),
    "수리 없이 출고 설정을 저장했습니다",
  );
}

/** 부품대기 선납 문구(대표 2026-12-10 "선납 부품대기 출고는 정비 명세에 부품 입고 시 해당 수리를 진행한다는 문구") */
export async function savePartsOutAction(form: FormData) {
  const user = await requireUser();
  const { savePartsOutConfig } = await import("@/modules/repair/parts-out");
  await run("norepair", async () => savePartsOutConfig(await getDb(), user, { prepayText: s(form, "prepayText") }), "부품대기 선납 문구를 저장했습니다");
}

/** 끝난 공정 칸 작업 시간 지금 방식으로 다시 재기(대표 2026-12-18) */
export async function recalcMinutesAction() {
  const user = await requireUser();
  const { recalcAll } = await import("@/modules/repair/cell-recalc");
  await run("parts", async () => recalcAll(await getDb(), user), "끝난 칸 작업 시간을 다시 쟀습니다. 바꾸기 전 값은 보관해 두었습니다");
}

/** 다시 재기 전 값으로 되돌리기 */
export async function revertMinutesAction() {
  const user = await requireUser();
  const { revertRecalc } = await import("@/modules/repair/cell-recalc");
  await run("parts", async () => revertRecalc(await getDb(), user), "다시 재기 전 작업 시간으로 되돌렸습니다");
}
