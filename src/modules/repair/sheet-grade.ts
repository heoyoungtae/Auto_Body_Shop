// 판금 단계표(설정 › 견적 기준 › 판금 단계)와 사진 판독 시험(수리 업무 › 판금 사진 판독(시험)) 저장·불러오기·판독.
// 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인", "외부 API 안쓰고 자체 알고리즘으로":
// 판독은 앱 안의 규칙(sheet-grade-rules.ts judgeSheet)으로만 한다. 사진은 밖으로 보내지 않는다. 결과는 시험 기록에만 남고 견적·진단에는 넣지 않는다.
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, estimate, estimateLine, portalOrder, repairOrder, roDamage, roPhoto, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, sniffImage, storeFile } from "@/modules/platform/storage";
import { seoulDateTime } from "@/modules/platform/time";
import { partName } from "./body-map";
import { cleanMeasure, DEFAULT_GRADE, DEFAULT_LAB, judgeSheet, type JudgeInput, LAB_KEEP, type LabRun, type LabSettings, measureCm, normGrade, normRuns, type SheetGrade, tierOfWon } from "./sheet-grade-rules";

const GRADE_KEY = "sheet.grade";
const LAB_KEY = "sheet.lab";
const RUNS_KEY = "sheet.lab.runs";

type Actor = { id: string; roles: Role[] };

async function readConfig(db: Db, key: string): Promise<unknown> {
  const [r] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, key));
  return r?.data ?? null;
}
async function writeConfig(db: Db, key: string, data: unknown, by: string) {
  const now = new Date();
  await db
    .insert(appConfig)
    .values({ key, data, updatedBy: by, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: now } });
}

// ── 판금 단계표
export const loadGrade = async (db: Db): Promise<SheetGrade> => normGrade(await readConfig(db, GRADE_KEY));

export async function saveGrade(db: Db, actor: Actor, grade: SheetGrade) {
  if (!can(actor, "settings.edit")) throw new UserError("판금 단계표는 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const before = await loadGrade(db);
  await writeConfig(db, GRADE_KEY, grade, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "sheet.grade", entityType: "app_config", entityId: GRADE_KEY, before, after: grade });
}

export async function resetGrade(db: Db, actor: Actor) {
  await saveGrade(db, actor, DEFAULT_GRADE);
}

// ── 시험 설정
export async function loadLab(db: Db): Promise<LabSettings> {
  const r = (await readConfig(db, LAB_KEY)) as Partial<LabSettings> | null;
  const n = Number(r?.photoMax);
  return { photoMax: Number.isInteger(n) && n >= 1 && n <= 8 ? n : DEFAULT_LAB.photoMax };
}
export async function saveLab(db: Db, actor: Actor, next: LabSettings) {
  if (!can(actor, "settings.edit")) throw new UserError("사진 판독 설정은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  if (!(Number.isInteger(next.photoMax) && next.photoMax >= 1 && next.photoMax <= 8)) throw new UserError("한 번에 올릴 사진은 1~8장으로 적어 주세요");
  const before = await loadLab(db);
  await writeConfig(db, LAB_KEY, { photoMax: next.photoMax }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "sheet.lab", entityType: "app_config", entityId: LAB_KEY, before, after: next });
}

// ── 시험 기록
export const loadRuns = async (db: Db): Promise<LabRun[]> => normRuns(await readConfig(db, RUNS_KEY));
async function addRun(db: Db, run: LabRun) {
  const runs = await loadRuns(db);
  await writeConfig(db, RUNS_KEY, [run, ...runs].slice(0, LAB_KEEP), run.by);
}
export async function removeRun(db: Db, actor: Actor, id: string) {
  if (!canRun(actor)) throw new UserError("시험 기록은 견적 담당·대표가 지웁니다");
  const runs = await loadRuns(db);
  await writeConfig(db, RUNS_KEY, runs.filter((r) => r.id !== id), actor.id);
}

const canRun = (a: Actor) => can(a, "estimate.write") || can(a, "settings.edit");

/** 화면에서 보낸 판독 입력(잰 점·표시·깊이). 크기는 잰 점이 있으면 서버가 다시 계산하고, 없으면 직접 적은 cm */
export type LabAsk = { sheetAsked: boolean; part: string | null; memo: string | null; marks: string[]; depthMm: number | null; sizeCm: number | null; agreeWon: number | null; measure: unknown; measureIndex: number | null };

function judgeOf(g: SheetGrade, ask: LabAsk) {
  const measure = cleanMeasure(ask.measure);
  const measured = measureCm(measure);
  const allMarks = new Set(g.tiers.flatMap((t) => t.marks));
  const input: JudgeInput = {
    part: ask.part,
    sizeCm: measured ?? (ask.sizeCm != null && ask.sizeCm >= 0 && ask.sizeCm <= 500 ? ask.sizeCm : null),
    depthMm: ask.depthMm != null && ask.depthMm >= 0 && ask.depthMm <= 200 ? ask.depthMm : null,
    marks: ask.marks.filter((m) => allMarks.has(m)),
    agreeWon: ask.agreeWon != null && ask.agreeWon >= 0 ? ask.agreeWon : null,
    sheetAsked: ask.sheetAsked,
  };
  return { input, measure: measured != null ? measure : null, result: judgeSheet(g, input) };
}

async function saveRun(db: Db, actor: Actor, run: Omit<LabRun, "id" | "at" | "by">) {
  const full: LabRun = { ...run, id: randomUUID(), at: seoulDateTime(new Date()), by: actor.id };
  await addRun(db, full);
  await writeAudit(db, { actorId: actor.id, action: "sheet.lab_run", entityType: run.docNo ? "repair_order" : "app_config", entityId: run.docNo ?? RUNS_KEY, after: { tier: full.result.tier, won: full.result.won, sizeCm: full.input.sizeCm } });
  return full;
}

/** 직접 올린 사진 판독(사진은 우리 보관함에만 둔다) */
export async function judgeUpload(db: Db, actor: Actor, files: Uint8Array[], ask: LabAsk) {
  if (!canRun(actor)) throw new UserError("사진 판독 시험은 견적 담당·대표가 합니다");
  const lab = await loadLab(db);
  const list = files.filter((f) => f.length);
  if (!list.length) throw new UserError("사진을 한 장 이상 골라 주세요");
  if (list.length > lab.photoMax) throw new UserError(`사진은 한 번에 ${lab.photoMax}장까지입니다(설정에서 바꿈)`);
  const paths: string[] = [];
  for (const b of list) {
    if (b.length > MAX_IMAGE_BYTES) throw new UserError("사진이 너무 큽니다(6MB까지)");
    const t = sniffImage(b);
    if (!t) throw new UserError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
    paths.push(await storeFile("lab/sheet", b, IMAGE_TYPES[t]));
  }
  const j = judgeOf(await loadGrade(db), ask);
  return saveRun(db, actor, { src: "upload", part: ask.part, memo: ask.memo, photos: paths, measurePhoto: j.measure && ask.measureIndex != null ? (paths[ask.measureIndex] ?? null) : null, ...j });
}

// ── 지난 테크베이 차와 맞춰 보기
/** sheetAsked: 테크베이 요청 글(이 진단 줄이 맡은 요청)에 '판금'이 있음. ask: 그 요청 글 */
export type RoCase = { roId: string; docNo: string; plate: string; damageId: string; label: string; part: string; actualWon: number; photos: string[]; sheetAsked: boolean; ask: string };

/** 판금(복원 포함) 금액이 있는 지난 테크베이 수리 건의 진단 줄과 그 사진 */
export async function roCases(db: Db, limit = 40): Promise<RoCase[]> {
  const ros = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, plate: vehicle.plateNo, checked: portalOrder.checked })
    .from(repairOrder)
    .innerJoin(portalOrder, and(eq(portalOrder.consultationId, repairOrder.consultationId), eq(portalOrder.platform, "techbay")))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .orderBy(desc(repairOrder.docNo))
    .limit(limit);
  if (!ros.length) return [];
  const roIds = [...new Set(ros.map((r) => r.id))];
  const ests = await db
    .select({ id: estimate.id, roId: estimate.repairOrderId, rev: estimate.rev })
    .from(estimate)
    .where(and(inArray(estimate.repairOrderId, roIds), ne(estimate.status, "void")));
  const latest = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if ((latest.get(e.roId)?.rev ?? -1) < e.rev) latest.set(e.roId, e);
  const estIds = [...latest.values()].map((e) => e.id);
  if (!estIds.length) return [];
  const lines = await db
    .select({ id: estimateLine.id, estimateId: estimateLine.estimateId, damageId: estimateLine.damageId, category: estimateLine.category, laborWon: estimateLine.laborWon, qty: estimateLine.qty, unitWon: estimateLine.unitWon, fromLineId: estimateLine.fromLineId })
    .from(estimateLine)
    .where(inArray(estimateLine.estimateId, estIds));
  const sheet = lines.filter((l) => l.damageId && (l.category === "sheet" || l.category === "restore"));
  if (!sheet.length) return [];
  const damages = await db.select().from(roDamage).where(inArray(roDamage.id, [...new Set(sheet.map((l) => l.damageId!))]));
  const close = await db.select({ damageId: roPhoto.damageId, path: roPhoto.path }).from(roPhoto).where(inArray(roPhoto.damageId, damages.map((d) => d.id)));
  // 테크베이 결과보고서 사진은 요청 줄별 공정 칸에 붙는다(result-photos.ts): 그 칸의 견적 줄 → 진단 줄
  const steps = await db
    .select({ roId: workOrder.repairOrderId, lineIds: workStep.lineIds, photos: workStep.photos })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .where(inArray(workOrder.repairOrderId, roIds));
  const root = new Map(lines.map((l) => [l.id, l.fromLineId ?? l.id]));
  const allLines = await db.select({ id: estimateLine.id, fromLineId: estimateLine.fromLineId, damageId: estimateLine.damageId }).from(estimateLine).innerJoin(estimate, eq(estimate.id, estimateLine.estimateId)).where(inArray(estimate.repairOrderId, roIds));
  for (const l of allLines) root.set(l.id, l.fromLineId ?? l.id);
  const dmgOfRoot = new Map<string, string>();
  for (const l of allLines) if (l.damageId) dmgOfRoot.set(root.get(l.id)!, l.damageId);
  const stepPhotos = new Map<string, string[]>();
  for (const s of steps) {
    const ds = new Set(s.lineIds.map((i) => dmgOfRoot.get(root.get(i) ?? i)).filter((x): x is string => !!x));
    for (const d of ds) stepPhotos.set(d, [...(stepPhotos.get(d) ?? []), ...s.photos]);
  }
  const roOf = new Map(ros.map((r) => [r.id, r]));
  const out: RoCase[] = [];
  for (const d of damages.sort((a, b) => a.seq - b.seq)) {
    const r = roOf.get(d.repairOrderId);
    if (!r) continue;
    const won = sheet.filter((l) => l.damageId === d.id).reduce((s, l) => s + l.laborWon + l.qty * l.unitWon, 0);
    const photos = [...new Set([...close.filter((p) => p.damageId === d.id).map((p) => p.path), ...(stepPhotos.get(d.id) ?? [])])];
    const reqLines = ((r.checked?.lines ?? []) as { no?: number; text?: string }[]).filter((l) => (d.reqNos ?? []).includes(Number(l.no)));
    const ask = reqLines.map((l) => String(l.text ?? "")).join(" / ");
    out.push({ roId: r.id, docNo: r.docNo, plate: r.plate, damageId: d.id, label: `${String.fromCharCode(0x2460 + d.seq - 1)} ${partName(d.part, d.subPart)}`, part: d.part, actualWon: won, photos, sheetAsked: /판금/.test(ask), ask });
  }
  return out.sort((a, b) => (a.docNo < b.docNo ? 1 : a.docNo > b.docNo ? -1 : 0));
}

/** 지난 수리 건 진단 줄 하나를 판독해 실제 청구 금액과 맞춰 본다 */
export async function judgeRoCase(db: Db, actor: Actor, damageId: string, ask: LabAsk & { measurePhoto: string | null }) {
  if (!canRun(actor)) throw new UserError("사진 판독 시험은 견적 담당·대표가 합니다");
  const c = (await roCases(db, 200)).find((x) => x.damageId === damageId);
  if (!c) throw new UserError("맞춰 볼 진단 줄을 찾지 못했습니다(테크베이 차의 판금 견적 줄만 됩니다)");
  const grade = await loadGrade(db);
  const j = judgeOf(grade, { ...ask, part: c.part, sheetAsked: c.sheetAsked });
  const photo = ask.measurePhoto && c.photos.includes(ask.measurePhoto) ? ask.measurePhoto : null;
  return saveRun(db, actor, { src: "ro", roId: c.roId, docNo: c.docNo, damageId: c.damageId, label: c.label, part: c.part, memo: ask.memo, photos: c.photos.slice(0, 12), measurePhoto: j.measure ? photo : null, ...j, actualWon: c.actualWon, actualTier: tierOfWon(grade, c.actualWon, c.part.includes("bumper")) });
}

/** 기록 화면에 보일 이름 */
export async function userNames(db: Db, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const rows = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(ids)]));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}
