// 사무실 대기 서버 알림(대표 2026-12-21 2단계): 집 미니 PC 가 멈추면 앱도 멈추므로 앱 알림을 보낼 수 없다.
// 그래서 사무실 대기 서버가 미리 만들어 둔 앱 이미지로 이 함수를 불러(scripts/standby-alert.ts) 대표 휴대폰에 문자를 바로 보낸다.
// 대기 서버의 데이터베이스는 복제본(읽기만)이므로 아무것도 쓰지 않는다(발송 기록도 남기지 않음).
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, userRole } from "@/db/schema";
import { decrypt } from "@/modules/auth/crypto";
import { ADAPTERS } from "./providers";
import { MOBILE_RE, smsKind } from "./rules";
import { smsRuntime } from "./service";

/** 대표(owner) 모두에게 같은 문자. 문자 설정이 시험용(demo)이거나 번호가 없으면 보내지 않고 까닭을 돌려준다 */
export async function sendOwnerAlert(db: Db, text: string, f: typeof fetch = fetch) {
  const p = await smsRuntime(db);
  const rows = await db
    .select({ phoneEnc: appUser.phoneEnc })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(userRole.role, "owner"), eq(appUser.active, true), isNull(appUser.retiredOn)));
  const to = [
    ...new Set(
      rows
        .map((r) => {
          try {
            return r.phoneEnc ? decrypt(r.phoneEnc).replace(/\D/g, "") : "";
          } catch {
            return "";
          }
        })
        .filter((d) => MOBILE_RE.test(d)),
    ),
  ];
  if (!to.length) return { sent: 0, error: "대표 휴대폰 번호가 없습니다" };
  if (p.id === "demo") return { sent: 0, error: "문자 설정이 시험용입니다", to: to.length };
  const body = text.slice(0, 1000);
  const kind = smsKind(body) as "SMS" | "LMS";
  const res = await ADAPTERS[p.id].send(p.cfg, p.sender, to.map((t) => ({ to: t, text: body, kind, subject: "대기 서버" })), f);
  const ok = res.filter((r) => r.ok).length;
  return { sent: ok, error: ok === to.length ? undefined : (res.find((r) => !r.ok)?.error ?? "실패") };
}
