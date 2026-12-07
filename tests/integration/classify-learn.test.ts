// 고친 기록으로 자동 분류 배우기(대표 결정 2026-12-07): 남은 기록 모으기·다시 배우기·끄기/고정
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { auditLog, portalOrder } from "@/db/schema";
import { createBusinessCustomer } from "@/modules/customer/service";
import { textKey } from "@/modules/learn/classify-learn";
import { learnAll, loadLearn, pickFrom, placePrefs, saveLearnSettings, setLearnOverride } from "@/modules/learn/classify-learn-store";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const TEXT = "앞범퍼 하단 긁힘 - 정비";

async function orders(n: number) {
  const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
  for (let i = 0; i < n; i++)
    await db.insert(portalOrder).values({
      customerId: cid,
      platform: "techbay",
      extId: `o${i}`,
      checked: { at: `2026-12-0${i + 1}T01:00:00Z`, by: ids.advisor, lines: [{ no: 1, type: "외판", text: TEXT, read: TEXT, skip: false, method: "paint", items: [{ part: "f_bumper", kind: "S" }] }] },
    });
}

describe("고친 기록으로 배우기", () => {
  it("입고 전 확인 결과를 세어 배우고, 지난 기록으로 맞힌 비율을 잰다", async () => {
    await orders(4);
    const c = await learnAll(db, owner(), new Date("2026-12-07T00:00:00Z"));
    expect(c.req).toBe(4);
    const cfg = await loadLearn(db);
    const p = pickFrom(cfg, "req", textKey(TEXT));
    expect(p).toMatchObject({ n: 4, hit: 4 });
    expect(p?.payload).toEqual({ method: "paint" });
    // 규칙만으로는 방법을 못 읽어 0번, 4번째에 처음 배운 답(앞 3번)으로 맞힘
    expect(cfg.replay.req).toMatchObject({ total: 4, rule: 0, withLearn: 1, suggested: 1, right: 1 });
  });

  it("끄기·고정·기준 바꾸기", async () => {
    await orders(3);
    await learnAll(db, owner());
    const key = textKey(TEXT);
    expect(pickFrom(await loadLearn(db), "req", key)).not.toBeNull();
    await setLearnOverride(db, owner(), "req", key, "off");
    expect(pickFrom(await loadLearn(db), "req", key)).toBeNull();
    await setLearnOverride(db, owner(), "req", key, "on");
    await saveLearnSettings(db, owner(), { on: ["req"], min: 5, pct: 80 });
    expect(pickFrom(await loadLearn(db), "req", key)).toBeNull();
    await setLearnOverride(db, owner(), "req", key, "fix");
    expect(pickFrom(await loadLearn(db), "req", key)).toMatchObject({ fixed: true });
    await expect(setLearnOverride(db, { id: ids.advisor, roles: ["advisor"] }, "req", key, "off")).rejects.toThrow();
    // 요청 읽기는 다른 답으로 고치지 않는다
    await expect(setLearnOverride(db, owner(), "req", key, "fix", "skip")).rejects.toThrow();
  });

  it("작업 칸 자리 바꾸기 기록으로 작업장을 배운다", async () => {
    for (let i = 0; i < 3; i++) await db.insert(auditLog).values({ actorId: ids.owner, action: "work.move", entityType: "work_order", entityId: `WO-${i}`, before: { cell: "앞범퍼 조색/도장", workplaceId: "w1" }, after: { cell: "앞범퍼 조색/도장", workplaceId: "w2" } });
    await learnAll(db, owner());
    expect(placePrefs(await loadLearn(db))).toEqual({ "paint|앞범퍼": "w2" });
  });
});
