// 알림 기준 저장·불러오기(app_config 'notify.basis'). 바꾸는 것은 대표(권한표 '설정 바꾸기'), 바꾼 것은 감사 기록에 남긴다
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { DEFAULT_NOTIFY_BASIS, normNotifyBasis, type NotifyBasis } from "./notify-basis";

const KEY = "notify.basis";
type Actor = { id: string; roles: readonly Role[] };

export async function loadNotifyBasis(db: Db): Promise<NotifyBasis> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return c ? normNotifyBasis(c.data) : DEFAULT_NOTIFY_BASIS;
}

export const isDefaultNotify = (b: NotifyBasis) => JSON.stringify(b) === JSON.stringify(DEFAULT_NOTIFY_BASIS);

/** 일부만 바꿔 저장(바꾸지 않은 칸은 그대로) */
export async function saveNotifyBasis(db: Db, actor: Actor, patch: Partial<NotifyBasis>, what: string, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("알림 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const cur = await loadNotifyBasis(db);
  const next = normNotifyBasis({ ...cur, ...patch });
  if (JSON.stringify(next) === JSON.stringify(cur)) throw new UserError("바뀐 것이 없습니다");
  await db.insert(appConfig).values({ key: KEY, data: next, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "notify.basis", entityType: "app_config", entityId: KEY, before: cur, after: { what } });
  return next;
}

export async function resetNotifyBasis(db: Db, actor: Actor, now = new Date()) {
  return saveNotifyBasis(db, actor, DEFAULT_NOTIFY_BASIS, "처음 값으로", now);
}
