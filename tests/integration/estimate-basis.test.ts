// 설정 › 견적 기준: 부위 차례로 진단 번호 매기기, 같은 번호 안 차례, 보낸 뒤에는 번호 그대로(대표 2026-12-04)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate as estimateT } from "@/db/schema";
import { createConsultation } from "@/modules/customer/service";
import { DIRECTION_SLOTS } from "@/modules/repair/rules";
import { addPhoto, confirmDiagnosis, listDamage, saveDamage, signIntake, startRepair } from "@/modules/repair/service";
import { createEstimate, getEstimate, moveLineOrder } from "@/modules/repair/estimate";
import { basisAudit, basisHistory, loadBasis, resetBasis, revertBasis, saveCalc, saveCatOrder, savePartOrder } from "@/modules/repair/estimate-basis-store";
import { DEFAULT_PART_ORDER } from "@/modules/repair/estimate-basis";
import { seedShop, testDb } from "./db";
import { TINY_PNG, TINY_WEBP } from "../fixtures/tiny-images";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-04T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

/** 진단에서 도어를 먼저, 앞범퍼를 나중에 적은 수리 건 */
async function estimating() {
  const c = await createConsultation(
    db,
    ids.advisor,
    {
      newCustomer: { name: "홍길동", phone: "010-1234-5678" },
      consent: {
        required: true,
        photo: false,
        marketing: false,
        method: "phone",
      },
      newVehicle: {
        plateNo: "12가3456",
        model: "아반떼",
        year: 2021,
        options: [],
      },
      channel: "phone",
      damageTypes: ["찌그러짐"],
      damageParts: "",
      methods: [],
      insurance: "self",
      result: "open",
      partsPref: "",
    },
    now,
  );
  const { id } = await startRepair(db, ids.advisor, c.id, now);
  for (const s of [...DIRECTION_SLOTS, "dash"]) await addPhoto(db, ids.advisor, id, s, TINY_WEBP);
  await signIntake(
    db,
    ids.advisor,
    id,
    {
      mileage: 45000,
      bodyNotes: [],
      warningLights: "",
      marks: [],
      valuables: "",
      valuablesNone: true,
      devices: [],
      keyCount: 1,
      keyTag: "",
      coversOn: true,
      parkSpot: "",
      delivered: false,
      driverName: "",
      intakeNote: "",
      agreeChecked: true,
      agreeMove: true,
      signerName: "홍길동",
      signaturePng: TINY_PNG,
      consentNow: false,
    },
    now,
  );
  const tech = { id: ids.tech1, roles: ["technician" as const] };
  await saveDamage(db, tech, id, {
    part: "l_f_door",
    kind: "D",
    sizeCm: 8,
    depthMm: 2,
    paintLayer: "base",
    crease: false,
    broken: false,
    structural: false,
  });
  await saveDamage(db, tech, id, {
    part: "f_bumper",
    kind: "D",
    sizeCm: 30,
    depthMm: 5,
    paintLayer: "base",
    crease: false,
    broken: false,
    structural: false,
  });
  await confirmDiagnosis(db, boss(), id, "", now);
  return id;
}
const parts = async (roId: string) => (await listDamage(db, roId)).map((d) => d.part);

describe("설정 › 견적 기준", () => {
  it("번호순 정렬: 보내기 전이면 번호를 부위 차례로 다시 매기고, 같은 번호 안 차례도 설정을 따른다", async () => {
    const roId = await estimating();
    expect(await parts(roId)).toEqual(["l_f_door", "f_bumper"]); // 적은 순서
    const { id } = await createEstimate(db, advisor(), roId, now);
    const any = (await getEstimate(db, id)).lines[0];
    const r = await moveLineOrder(db, advisor(), id, any.id, "sort");
    expect(r).toEqual({ renumbered: 2, locked: false });
    expect(await parts(roId)).toEqual(["f_bumper", "l_f_door"]); // 처음 차례: 앞 → 운전석 옆
    let e = await getEstimate(db, id);
    const bumper = (await listDamage(db, roId))[0];
    expect(e.lines[0].damageId).toBe(bumper.id);

    // 대표가 차례를 바꾸면(도어를 맨 앞) 다음 정렬부터 따른다
    await savePartOrder(db, owner(), ["l_f_door", ...DEFAULT_PART_ORDER.filter((p) => p !== "l_f_door")], "도어 맨 앞", now);
    await moveLineOrder(db, advisor(), id, any.id, "sort");
    expect(await parts(roId)).toEqual(["l_f_door", "f_bumper"]);

    // 같은 번호 안 차례: 도색을 맨 앞으로
    await saveCatOrder(db, owner(), ["paint", "detach", "sheet", "spot", "part", "etc"], now);
    await moveLineOrder(db, advisor(), id, any.id, "sort");
    e = await getEstimate(db, id);
    const first = e.lines.filter((l) => l.damageId === e.lines[0].damageId);
    expect(first[0].category).toBe("paint");

    // 고객에게 보낸 뒤에는 번호를 바꾸지 않는다
    await resetBasis(db, owner(), "part", now);
    await db.update(estimateT).set({ status: "sent" }).where(eq(estimateT.id, id));
    expect(await moveLineOrder(db, advisor(), id, any.id, "sort")).toEqual({
      renumbered: 0,
      locked: true,
    });
    expect(await parts(roId)).toEqual(["l_f_door", "f_bumper"]);
  });

  it("대표만 바꾸고, 이력이 남고 되돌린다", async () => {
    await expect(savePartOrder(db, boss(), [...DEFAULT_PART_ORDER].reverse(), "뒤집기", now)).rejects.toThrow(/대표/);
    await savePartOrder(db, owner(), [...DEFAULT_PART_ORDER].reverse(), "뒤집기", now);
    expect((await loadBasis(db)).partOrder[0]).toBe(DEFAULT_PART_ORDER.at(-1));
    await expect(savePartOrder(db, owner(), [...DEFAULT_PART_ORDER].reverse(), "또", now)).rejects.toThrow(/바뀐 것이 없습니다/);
    const h = await basisHistory(db);
    expect(h[0].what).toBe("뒤집기");
    await revertBasis(db, owner(), h[0].at, new Date(now.getTime() + 1000));
    expect((await loadBasis(db)).partOrder).toEqual(DEFAULT_PART_ORDER);
    expect((await basisAudit(db)).filter((a) => a.action === "estimate.basis").length).toBe(2);
  });

  it("계산 비율: 저장·이력·처음 값으로, 예전 이력 되돌리기는 비율을 건드리지 않는다", async () => {
    await savePartOrder(db, owner(), [...DEFAULT_PART_ORDER].reverse(), "뒤집기", now);
    await saveCalc(db, owner(), { spotPct: "60", moldingWords: "몰딩, 엠블럼" }, new Date(now.getTime() + 1000));
    let b = await loadBasis(db);
    expect([b.calc.spotPct, b.calc.innerPct, b.calc.moldingWords]).toEqual([60, 50, ["몰딩", "엠블럼"]]);
    const h = await basisHistory(db);
    expect(h[0].what).toMatch(/부분도색 50% → 60%/);
    expect(h[0].what).toMatch(/\+엠블럼/);
    // 부위 차례 이력을 되돌려도 비율은 그대로
    await revertBasis(db, owner(), h[1].at, new Date(now.getTime() + 2000));
    b = await loadBasis(db);
    expect(b.partOrder).toEqual(DEFAULT_PART_ORDER);
    expect(b.calc.spotPct).toBe(60);
    await resetBasis(db, owner(), "calc", new Date(now.getTime() + 3000));
    expect((await loadBasis(db)).calc.spotPct).toBe(50);
  });
});
