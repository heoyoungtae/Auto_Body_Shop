// 판금 단계표(설정 › 견적 기준 › 판금 단계) 저장·불러오기. 견적 판금 줄에서 고르는 단계·금액의 기준(대표 2026-12-09).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_GRADE, normGrade, type SheetGrade } from "./sheet-grade-rules";

const GRADE_KEY = "sheet.grade";

type Actor = { id: string; roles: Role[] };

export async function loadGrade(db: Db): Promise<SheetGrade> {
  const [r] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, GRADE_KEY));
  return normGrade(r?.data ?? null);
}

export async function saveGrade(db: Db, actor: Actor, grade: SheetGrade) {
  if (!can(actor, "settings.edit")) throw new UserError("판금 단계표는 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const before = await loadGrade(db);
  const now = new Date();
  await db
    .insert(appConfig)
    .values({ key: GRADE_KEY, data: grade, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: grade, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "sheet.grade", entityType: "app_config", entityId: GRADE_KEY, before, after: grade });
}

export async function resetGrade(db: Db, actor: Actor) {
  await saveGrade(db, actor, DEFAULT_GRADE);
}
