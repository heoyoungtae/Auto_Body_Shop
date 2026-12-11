// 작업장 태블릿 얼굴 인식 본인 확인 — 저장·견주기(대표 2026-12-11). 규칙은 face-rules.ts.
// 특징값은 민감정보 키로 암호화해 app_user 에 둔다. 태블릿에는 내려보내지 않고, 서버에서만 견준다.
import { and, desc, eq, gte, inArray, isNotNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, faceTry, userRole } from "@/db/schema";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { bestDistance, failsInRow, FACE_LEVEL_DIST, FACE_SAMPLES, faceStats, samplesAgree, type FaceLevel, type FaceStat } from "./face-rules";

type Actor = { id: string; roles: Role[] };

function samplesOf(enc: string | null | undefined): number[][] {
  if (!enc) return [];
  try {
    const v = JSON.parse(decrypt(enc));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export type MyFace = { consentAt: Date | null; enrolledAt: Date | null; samples: number };

export async function myFace(db: Db, userId: string): Promise<MyFace> {
  const [u] = await db.select({ c: appUser.faceConsentAt, d: appUser.faceDescEnc, e: appUser.faceEnrolledAt }).from(appUser).where(eq(appUser.id, userId));
  return { consentAt: u?.c ?? null, enrolledAt: u?.d ? (u.e ?? null) : null, samples: samplesOf(u?.d).length };
}

/** 동의 켜기·끄기(본인만). 끄면 특징값을 바로 지운다 */
export async function setFaceConsent(db: Db, userId: string, on: boolean, now = new Date()) {
  const cur = await myFace(db, userId);
  if (on) {
    if (cur.consentAt) return;
    await db.update(appUser).set({ faceConsentAt: now }).where(eq(appUser.id, userId));
  } else {
    await db.update(appUser).set({ faceConsentAt: null, faceDescEnc: null, faceEnrolledAt: null }).where(eq(appUser.id, userId));
  }
  await writeAudit(db, { actorId: userId, action: on ? "face.consent" : "face.withdraw", entityType: "app_user", entityId: userId, after: { at: now.toISOString(), deleted: !on && cur.samples > 0 } });
}

/** 얼굴 등록(본인, 동의한 뒤). 조금씩 다른 각도로 찍은 특징값 여러 개 */
export async function enrollFace(db: Db, userId: string, descs: number[][], now = new Date()) {
  const cur = await myFace(db, userId);
  if (!cur.consentAt) throw new UserError("먼저 '태블릿 얼굴 인식 동의'를 켜 주세요");
  if (descs.length < FACE_SAMPLES) throw new UserError(`얼굴을 ${FACE_SAMPLES}번 찍어야 합니다. 다시 해 주세요`);
  if (!samplesAgree(descs)) throw new UserError("찍은 얼굴끼리 너무 다릅니다. 혼자 화면 가운데에 얼굴을 두고 다시 해 주세요");
  await db.update(appUser).set({ faceDescEnc: encrypt(JSON.stringify(descs), "sensitive"), faceEnrolledAt: now }).where(eq(appUser.id, userId));
  await writeAudit(db, { actorId: userId, action: "face.enroll", entityType: "app_user", entityId: userId, after: { samples: descs.length } });
}

/** 본인이 등록한 얼굴만 지우기(동의는 그대로, 다시 등록은 태블릿에서) */
export async function clearMyFace(db: Db, userId: string) {
  await db.update(appUser).set({ faceDescEnc: null, faceEnrolledAt: null }).where(eq(appUser.id, userId));
  await writeAudit(db, { actorId: userId, action: "face.clear", entityType: "app_user", entityId: userId });
}

/**
 * 태블릿에서 얼굴 등록(대표 2026-12-11 "태블릿 하나에서만 등록"): 태블릿 ⚙ › 얼굴 등록 → 이름 → PIN → 동의 체크 → 세 번 찍기.
 * 같은 카메라로 등록해야 잘 맞으므로 등록은 여기서만 한다. 동의는 본인이 그 자리에서 체크한 것(PIN 으로 본인 확인)
 */
export async function enrollOnTablet(db: Db, userId: string, consent: boolean, descs: number[][], now = new Date()) {
  if (!consent) throw new UserError("동의 칸에 체크해야 등록합니다. 동의하지 않아도 PIN 으로 똑같이 씁니다");
  await setFaceConsent(db, userId, true, now);
  await enrollFace(db, userId, descs, now);
}

/** 대표가 등록된 얼굴 지우기(동의는 작업자 본인 것이라 그대로) */
export async function clearFaceBy(db: Db, actor: Actor, userId: string) {
  if (!can(actor, "settings.edit")) throw new UserError("등록된 얼굴 지우기는 대표가 합니다");
  await db.update(appUser).set({ faceDescEnc: null, faceEnrolledAt: null }).where(eq(appUser.id, userId));
  await writeAudit(db, { actorId: actor.id, action: "face.clear", entityType: "app_user", entityId: userId });
}

/** 동의하고 등록한 작업자(태블릿 이름 줄에서 얼굴로 확인할 사람) */
export async function faceReadyIds(db: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.select({ id: appUser.id }).from(appUser).where(and(inArray(appUser.id, ids), isNotNull(appUser.faceConsentAt), isNotNull(appUser.faceDescEnc)));
  return new Set(rows.map((r) => r.id));
}

/** 실패가 이어진 채 이 시간 안이면 얼굴을 더 받지 않고 PIN 으로(마구 대 보기 막기) */
const FAIL_WINDOW_MS = 10 * 60_000;

/** 얼굴 견주기. 통과면 true. 실패가 설정 횟수만큼 이어지면 PIN 으로 넘기라는 오류 */
export async function faceCheck(db: Db, userId: string, probe: number[], ms: number | null, level: FaceLevel, failMax: number, now = new Date()): Promise<{ ok: boolean; left: number }> {
  const [u] = await db.select({ c: appUser.faceConsentAt, d: appUser.faceDescEnc, active: appUser.active }).from(appUser).where(eq(appUser.id, userId));
  const saved = u?.c && u.active ? samplesOf(u.d) : [];
  if (!saved.length) throw new UserError("얼굴을 등록하지 않은 사람입니다. PIN 으로 확인하세요");
  const recent = await db
    .select({ ok: faceTry.ok, kind: faceTry.kind })
    .from(faceTry)
    .where(and(eq(faceTry.userId, userId), gte(faceTry.at, new Date(now.getTime() - FAIL_WINDOW_MS))))
    .orderBy(desc(faceTry.at))
    .limit(20);
  if (failsInRow(recent) >= failMax) return { ok: false, left: 0 };
  const dist = bestDistance(saved, probe);
  const ok = dist < FACE_LEVEL_DIST[level];
  await db.insert(faceTry).values({ userId, kind: "face", ok, ms: ok && ms != null ? Math.max(0, Math.min(600_000, Math.round(ms))) : null, dist: Number.isFinite(dist) ? Math.round(dist * 1000) : null, at: now });
  return { ok, left: ok ? failMax : Math.max(0, failMax - failsInRow([{ ok, kind: "face" }, ...recent])) };
}

/** 얼굴이 안 맞아 PIN 으로 들어간 것(시범 숫자) */
export async function notePinAfterFace(db: Db, userId: string, now = new Date()) {
  await db.insert(faceTry).values({ userId, kind: "pin", ok: true, at: now });
}

export type FaceRow = { id: string; name: string; consentAt: Date | null; enrolledAt: Date | null; stat: FaceStat };

/** 설정 › 작업장 태블릿 '얼굴 인식 동의 현황'(기술자) + 최근 며칠 시범 숫자 */
export async function faceOverview(db: Db, days = 14, now = new Date()): Promise<{ rows: FaceRow[]; all: FaceStat }> {
  const techs = await db
    .select({ id: appUser.id, name: appUser.name, c: appUser.faceConsentAt, d: appUser.faceDescEnc, e: appUser.faceEnrolledAt })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), eq(userRole.role, "technician")));
  const uniq = [...new Map(techs.map((t) => [t.id, t])).values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const tries = uniq.length
    ? await db
        .select({ userId: faceTry.userId, ok: faceTry.ok, ms: faceTry.ms, kind: faceTry.kind, at: faceTry.at })
        .from(faceTry)
        .where(and(inArray(faceTry.userId, uniq.map((t) => t.id)), gte(faceTry.at, new Date(now.getTime() - days * 86400_000))))
    : [];
  return {
    rows: uniq.map((t) => ({ id: t.id, name: t.name, consentAt: t.c, enrolledAt: t.d ? t.e : null, stat: faceStats(tries.filter((x) => x.userId === t.id)) })),
    all: faceStats(tries),
  };
}

/** 퇴사(계정 잠금)·사용 중지한 사람의 얼굴 특징값은 바로 지운다. 서버 1분 보고마다(대상이 있을 때만 씀) */
export async function purgeFaceGone(db: Db) {
  const gone = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(and(or(isNotNull(appUser.faceDescEnc), isNotNull(appUser.faceConsentAt)), or(eq(appUser.active, false), isNotNull(appUser.retiredOn))));
  if (!gone.length) return 0;
  await db.update(appUser).set({ faceConsentAt: null, faceDescEnc: null, faceEnrolledAt: null }).where(inArray(appUser.id, gone.map((g) => g.id)));
  for (const g of gone) await writeAudit(db, { actorId: null, action: "face.purge", entityType: "app_user", entityId: g.id });
  return gone.length;
}
