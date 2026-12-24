// 차종별 배운 줄(대표 2026-12-24 '바로 넣고 배운 줄 딱지'): 발급할 때 손으로 더한 탈부착 줄을 배우고, 같은 차종 견적에 딱지 달고 넣는다
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { roDamage } from "@/db/schema";
import {
  autoLineDiff,
  autoWant,
  createEstimate,
  getEstimate,
  issueEstimate,
  reviewEstimate,
  saveEstimateHeader,
  saveLine,
  submitEstimate,
} from "@/modules/repair/estimate";
import { LEARNED_NOTE } from "@/modules/repair/estimate-rules";
import {
  loadLearned,
  removeLearned,
  toggleLearned,
} from "@/modules/repair/learned-lines";
import { saveShopInfo } from "@/modules/platform/shop";
import { estimating } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-24T01:00:00Z");
const NAME = "운전석 앞도어 가니시 탈부착";

describe("차종별 배운 줄", () => {
  it("발급하면 손으로 더한 탈부착 줄을 그 차종으로 배우고, 다음 견적 줄에 딱지 달고 넣는다", async () => {
    const advisor = { id: ids.advisor, roles: ["advisor" as const] };
    const owner = { id: ids.owner, roles: ["owner" as const] };
    const roId = await estimating(db, ids, now);
    const { id } = await createEstimate(db, advisor, roId, now);
    const door = (
      await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId))
    ).find((d) => d.part === "l_f_door")!;
    let e = await getEstimate(db, id);
    for (const l of e.lines.filter((x) => x.category === "part"))
      await saveLine(
        db,
        advisor,
        id,
        {
          id: l.id,
          payer: l.payer,
          category: "part",
          name: l.name,
          partCode: "D",
          partNo: "",
          qty: 1,
          unitWon: 180_000,
          laborMinutes: null,
          laborWon: null,
          note: "",
          autoItem: true,
        },
        now,
      );
    await saveLine(
      db,
      advisor,
      id,
      {
        payer: "general",
        category: "detach",
        name: NAME,
        partCode: "",
        partNo: "",
        qty: 1,
        unitWon: 0,
        laborMinutes: null,
        laborWon: 20000,
        note: "",
        damageId: door.id,
      },
      now,
    );
    await saveEstimateHeader(
      db,
      advisor,
      id,
      {
        kind: e.kind,
        paintGrade: "metallic",
        dueDate: "2026-12-26",
        note: "",
        registeredOn: "2021-03-15",
      },
      now,
    );
    await submitEstimate(db, advisor, id, now);
    await reviewEstimate(
      db,
      { id: ids.manager, roles: ["plant_manager"] },
      id,
      true,
      "",
      now,
    );
    await saveShopInfo(db, ids.owner, {
      name: "외관수리",
      ceo: "김대표",
      bizNo: "220-81-62517",
      repairRegNo: "제2026-1호",
      address: "경기도",
      phone: "031-000-0000",
    });
    await issueEstimate(db, advisor, id, now);

    const learned = await loadLearned(db);
    expect(
      learned.map((l) => [l.model, l.part, l.item.name, l.item.won, l.on]),
    ).toEqual([["아반떼", "l_f_door", NAME, 20000, true]]);
    e = await getEstimate(db, id);
    const want = await autoWant(db, e, now);
    expect(
      want
        .filter((l) => l.note === LEARNED_NOTE)
        .map((l) => [l.damageId, l.name, l.laborWon]),
    ).toEqual([[door.id, NAME, 20000]]);
    // 이제 그 줄은 손으로 더한 줄('＋규칙으로')로 보이지 않는다
    expect((await autoLineDiff(db, e, now)).extra).toEqual([]);
    // 끄고 지우기(대표)
    expect((await toggleLearned(db, owner, learned[0].id)).on).toBe(false);
    expect(
      (await autoWant(db, e, now)).some((l) => l.note === LEARNED_NOTE),
    ).toBe(false);
    await expect(toggleLearned(db, advisor, learned[0].id)).rejects.toThrow();
    await removeLearned(db, owner, learned[0].id);
    expect(await loadLearned(db)).toEqual([]);
  });
});
