// 판금 단계표(설정 › 견적 기준 › 판금 단계)와 사진 판독 시험(수리 업무 › 판금 사진 판독(시험)) 저장·불러오기·판독.
// 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인하여 보자": 판독 결과는 시험 기록에만 남고 견적·진단에는 넣지 않는다.
// 판독은 Anthropic Claude API(사진 보기)를 쓴다. 키는 대표가 설정에서 넣고 암호화해 둔다. 키가 없거나 꺼져 있으면 판독하지 않는다.
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import sharp from "sharp";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, estimate, estimateLine, portalOrder, repairOrder, roDamage, roPhoto, vehicle, workOrder, workStep } from "@/db/schema";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, readStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { partName } from "./body-map";
import {
  costWon,
  DEFAULT_GRADE,
  judgeAsk,
  judgeSystem,
  JudgeSchema,
  LAB_KEEP,
  type LabRun,
  type LabSettings,
  monthRuns,
  normGrade,
  normLab,
  type SheetGrade,
  tierOfWon,
} from "./sheet-grade-rules";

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

// ── 판독 설정(키는 암호화)
type LabStored = LabSettings & { keyEnc?: string | null };

export async function loadLab(db: Db): Promise<LabSettings & { hasKey: boolean }> {
  const raw = (await readConfig(db, LAB_KEY)) as LabStored | null;
  return { ...normLab(raw), hasKey: !!raw?.keyEnc };
}

async function labKey(db: Db): Promise<string | null> {
  const raw = (await readConfig(db, LAB_KEY)) as LabStored | null;
  if (!raw?.keyEnc) return null;
  try {
    return decrypt(raw.keyEnc);
  } catch {
    return null;
  }
}

/** key: 빈 글이면 그대로 둠, '-' 이면 지움 */
export async function saveLab(db: Db, actor: Actor, next: LabSettings, key: string) {
  if (!can(actor, "settings.edit")) throw new UserError("사진 판독 설정은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const raw = ((await readConfig(db, LAB_KEY)) as LabStored | null) ?? null;
  const k = key.trim();
  if (k && k !== "-" && !/^sk-ant-[\w-]{20,}$/.test(k)) throw new UserError("Anthropic API 키 모양이 아닙니다(sk-ant-로 시작). Claude 콘솔(platform.claude.com) › API Keys 에서 만든 키를 붙여 넣으세요");
  const keyEnc = k === "-" ? null : k ? encrypt(k, "sensitive") : (raw?.keyEnc ?? null);
  const clean = normLab(next);
  await writeConfig(db, LAB_KEY, { ...clean, keyEnc }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "sheet.lab", entityType: "app_config", entityId: LAB_KEY, before: raw ? normLab(raw) : null, after: { ...clean, key: k === "-" ? "지움" : k ? "바꿈" : "그대로" } });
}

// ── 시험 기록
export async function loadRuns(db: Db): Promise<LabRun[]> {
  const raw = await readConfig(db, RUNS_KEY);
  return Array.isArray(raw) ? (raw as LabRun[]) : [];
}
async function addRun(db: Db, run: LabRun) {
  const runs = await loadRuns(db);
  await writeConfig(db, RUNS_KEY, [run, ...runs].slice(0, LAB_KEEP), run.by);
}
export async function removeRun(db: Db, actor: Actor, id: string) {
  if (!can(actor, "estimate.write") && !can(actor, "settings.edit")) throw new UserError("시험 기록은 견적 담당·대표가 지웁니다");
  const runs = await loadRuns(db);
  await writeConfig(db, RUNS_KEY, runs.filter((r) => r.id !== id), actor.id);
}

/** 판독기에 보낼 크기로 줄인 JPG(긴 쪽 1568칸: 그보다 크면 API 가 어차피 줄인다) */
async function forJudge(bytes: Uint8Array): Promise<string> {
  const out = await sharp(bytes).rotate().resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return out.toString("base64");
}

/** 사진을 판독기에 보내 단계를 받는다. 견적에는 아무것도 넣지 않는다 */
async function judge(db: Db, photos: string[], ask: { part?: string | null; memo?: string | null }, f?: typeof fetch) {
  const lab = await loadLab(db);
  if (!lab.on) throw new UserError("사진 판독이 꺼져 있습니다. 설정 › 견적 기준 › 판금 단계에서 대표가 켭니다");
  const key = await labKey(db);
  if (!key) throw new UserError("Anthropic API 키가 없습니다. 설정 › 견적 기준 › 판금 단계에서 대표가 키를 넣습니다");
  const ym = seoulDate().slice(0, 7);
  if (monthRuns(await loadRuns(db), ym) >= lab.monthMax) throw new UserError(`이번 달 판독 횟수(${lab.monthMax}번)를 다 썼습니다. 더 하려면 설정에서 한 달 횟수를 늘리세요`);
  const grade = await loadGrade(db);
  const images = await Promise.all(photos.slice(0, lab.photoMax).map(async (p) => forJudge(new Uint8Array(await readStored(p)))));
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000, ...(f ? { fetch: f } : {}) });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    ...images.map((data) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } })),
    { type: "text", text: judgeAsk({ ...ask, photos: images.length }) },
  ];
  try {
    const res = await client.beta.messages.create({
      model: lab.model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: zodOutputFormat(JudgeSchema) },
      system: judgeSystem(grade),
      messages: [{ role: "user", content }],
    });
    const used = { inTok: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0), outTok: res.usage.output_tokens, model: res.model };
    if (res.stop_reason === "refusal") return { error: "판독기가 이 사진은 판정하지 않았습니다", ...used };
    if (res.stop_reason === "max_tokens") return { error: "판독 답이 길어 끊겼습니다. 다시 해 보세요", ...used };
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { error: "판독 답을 읽지 못했습니다", ...used };
    }
    const ok = JudgeSchema.safeParse(parsed);
    if (!ok.success) return { error: "판독 답 모양이 맞지 않습니다", ...used };
    return { result: ok.data, ...used };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new UserError("Anthropic API 키가 맞지 않습니다. 설정에서 키를 다시 넣어 주세요");
    if (e instanceof Anthropic.PermissionDeniedError) throw new UserError("이 키로는 판독할 수 없습니다(권한 없음). Claude 콘솔에서 키 권한·결제 상태를 확인하세요");
    if (e instanceof Anthropic.RateLimitError) throw new UserError("판독 요청이 몰렸습니다. 잠시 뒤 다시 해 보세요");
    if (e instanceof Anthropic.BadRequestError) throw new UserError(`판독 요청이 거절되었습니다: ${e.message.slice(0, 200)}`);
    if (e instanceof Anthropic.APIConnectionError) throw new UserError("판독 서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요");
    if (e instanceof Anthropic.APIError) throw new UserError(`판독 서버 오류(${e.status ?? "?"}). 잠시 뒤 다시 해 보세요`);
    throw e;
  }
}

async function saveRun(db: Db, actor: Actor, base: Omit<LabRun, "id" | "at" | "by" | "model">, out: Awaited<ReturnType<typeof judge>>) {
  const lab = await loadLab(db);
  const run: LabRun = {
    ...base,
    id: randomUUID(),
    at: seoulDateTime(new Date()),
    by: actor.id,
    model: out.model,
    result: "result" in out ? out.result : undefined,
    error: "error" in out ? out.error : undefined,
    inTok: out.inTok,
    outTok: out.outTok,
    won: costWon(out.model, out.inTok, out.outTok, lab.usdKrw),
  };
  await addRun(db, run);
  await writeAudit(db, { actorId: actor.id, action: "sheet.lab_run", entityType: base.docNo ? "repair_order" : "app_config", entityId: base.docNo ?? RUNS_KEY, after: { tier: run.result?.tier ?? null, error: run.error ?? null, won: run.won } });
  return run;
}

const canRun = (a: Actor) => can(a, "estimate.write") || can(a, "settings.edit");

/** 직접 올린 사진 판독 */
export async function judgeUpload(db: Db, actor: Actor, files: Uint8Array[], ask: { part?: string | null; memo?: string | null }, f?: typeof fetch) {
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
  const out = await judge(db, paths, ask, f);
  return saveRun(db, actor, { src: "upload", part: ask.part ?? null, memo: ask.memo ?? null, photos: paths }, out);
}

// ── 지난 테크베이 차와 맞춰 보기
export type RoCase = { roId: string; docNo: string; plate: string; damageId: string; label: string; part: string; actualWon: number; photos: string[] };

/** 판금(복원 포함) 금액이 있는 지난 테크베이 수리 건의 진단 줄과 그 사진 */
export async function roCases(db: Db, limit = 40): Promise<RoCase[]> {
  const ros = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, plate: vehicle.plateNo })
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
    out.push({ roId: r.id, docNo: r.docNo, plate: r.plate, damageId: d.id, label: `${String.fromCharCode(0x2460 + d.seq - 1)} ${partName(d.part, d.subPart)}`, part: d.part, actualWon: won, photos });
  }
  return out.sort((a, b) => (a.docNo < b.docNo ? 1 : a.docNo > b.docNo ? -1 : 0));
}

/** 지난 수리 건 진단 줄 하나를 판독해 실제 청구 금액과 맞춰 본다 */
/** f: 시험에서 판독 서버 흉내 */
export async function judgeRoCase(db: Db, actor: Actor, damageId: string, f?: typeof fetch) {
  if (!canRun(actor)) throw new UserError("사진 판독 시험은 견적 담당·대표가 합니다");
  const c = (await roCases(db, 200)).find((x) => x.damageId === damageId);
  if (!c) throw new UserError("맞춰 볼 진단 줄을 찾지 못했습니다(테크베이 차의 판금 견적 줄만 됩니다)");
  if (!c.photos.length) throw new UserError(`${c.docNo} ${c.label}에 사진이 없습니다`);
  const grade = await loadGrade(db);
  const out = await judge(db, c.photos, { part: partName(c.part, null), memo: null }, f);
  return saveRun(db, actor, { src: "ro", roId: c.roId, docNo: c.docNo, damageId: c.damageId, label: c.label, part: partName(c.part, null), photos: c.photos.slice(0, (await loadLab(db)).photoMax), actualWon: c.actualWon, actualTier: tierOfWon(grade, c.actualWon, c.part.includes("bumper")) }, out);
}

/** 기록 화면에 보일 이름 */
export async function userNames(db: Db, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const rows = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(ids)]));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}
