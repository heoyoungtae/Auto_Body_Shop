// 사무실 대기 서버 휴대폰 알림(대표 2026-12-22, 문자는 보내지 않음). 본래 서버가 끊기면 앱도 멈추므로 앱이 알림을 보낼 수 없다.
// 그래서 대기 서버가 미리 만들어 둔 앱 이미지로 이 함수를 불러(scripts/standby-push.ts) 대표(또는 공장장) 휴대폰의 직원 앱을 깨운다.
// 푸시는 내용 없이 깨우기만 간다. 휴대폰은 앱 주소에서 알림 글을 못 받으면 대기 서버 화면(standby 주소)을 여는 알림을 띄운다(public/sw.js).
// 대기 서버의 데이터베이스는 복제본(읽기만)이므로 아무것도 쓰지 않는다(보낸 기록·없어진 기기 지우기도 하지 않음).
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, staffPush, userRole } from "@/db/schema";
import { readVapid, vapidAuth } from "@/modules/carbook/push";

export type StandbyPushWho = "owner" | "manager";

export async function sendStandbyPush(db: Db, who: StandbyPushWho, now = new Date(), f: typeof fetch = fetch) {
  const v = await readVapid(db);
  if (!v) return { sent: 0, devices: 0, error: "알림 열쇠가 아직 없습니다(앱에서 휴대폰 알림을 켠 적이 없음)" };
  const users = await db
    .selectDistinct({ id: appUser.id })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(userRole.role, who === "owner" ? "owner" : "plant_manager"), eq(appUser.active, true), isNull(appUser.retiredOn)));
  if (!users.length) return { sent: 0, devices: 0, error: "받을 사람이 없습니다" };
  const subs = await db.select({ endpoint: staffPush.endpoint }).from(staffPush).where(inArray(staffPush.userId, users.map((u) => u.id)));
  if (!subs.length) return { sent: 0, devices: 0, error: "휴대폰 알림을 켠 기기가 없습니다" };
  let sent = 0;
  for (const s of subs) {
    try {
      const r = await f(s.endpoint, { method: "POST", headers: { TTL: "600", Urgency: "high", Authorization: vapidAuth(v, s.endpoint, now), "Content-Length": "0" } });
      if (r.ok) sent++;
    } catch {
      /* 이 기기는 건너뛴다 */
    }
  }
  return { sent, devices: subs.length, error: sent ? undefined : "보내지 못했습니다" };
}
