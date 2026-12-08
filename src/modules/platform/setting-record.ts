// 설정 바꾼 기록(설정 › 바꾼 이력)에 앱이 직접 남기는 것. app_config·정책값·업체 단가·보험사 등은 DB 트리거가 남기고(0113),
// 여러 줄을 한 번에 바꾸는 전결 규정(구간 여러 줄)·계정 역할(역할 여러 줄)은 한 번 바꾼 것을 한 건으로 남기려고 여기서 남긴다.
import type { Db } from "@/db/client";
import { settingChange } from "@/db/schema";

export type SettingRecord = { area: "delegation" | "roles"; key: string; before: unknown; after: unknown; actorId: string | null; revertOf?: number | null; meta?: unknown };

export async function recordSetting(db: Db, r: SettingRecord) {
  if (JSON.stringify(r.before ?? null) === JSON.stringify(r.after ?? null)) return;
  await db.insert(settingChange).values({
    area: r.area,
    key: r.key,
    before: r.before ?? null,
    after: r.after ?? null,
    actorId: r.actorId,
    kind: r.revertOf ? "revert" : "change",
    revertOf: r.revertOf ?? null,
    meta: r.meta ?? null,
  });
}
