// 견적 기준 엑셀 받기·올리기: 받은 파일을 고쳐 올리면 바뀐 것만 보이고, 고른 것만 적용된다
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { readXlsxSheets } from "@/modules/bank/sheet-read";
import { writeXlsx } from "@/modules/platform/xlsx-write";
import { loadDetachRules } from "@/modules/repair/detach-rules";
import { DEFAULT_PART_ORDER } from "@/modules/repair/estimate-basis";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { applyBasisImport, basisWorkbook, pendingBasisImport, SHEETS, stageBasisImport } from "@/modules/repair/estimate-basis-xlsx";
import { loadSubParts } from "@/modules/repair/sub-parts";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const now = new Date("2026-12-04T02:00:00Z");

describe("견적 기준 엑셀", () => {
  it("받은 파일을 그대로 올리면 바뀐 것이 없다", async () => {
    const sheets = readXlsxSheets(await basisWorkbook(db));
    expect(sheets.map((s) => s.name)).toEqual(Object.values(SHEETS));
    const parts = sheets.find((s) => s.name === SHEETS.parts)!.grid;
    expect(parts.length).toBe(DEFAULT_PART_ORDER.length + 1);
    expect(parts.find((r) => r[1] === "r_bumper")?.[3]).toBe("뒤"); // 뒷범퍼는 조수석이 아니다
    expect(await stageBasisImport(db, owner(), await basisWorkbook(db), "견적기준.xlsx", now)).toEqual([]);
  });

  it("고친 칸만 보이고, 고른 것만 적용된다(엑셀에 없는 규칙 지우기는 처음엔 안 고름)", async () => {
    const sheets = readXlsxSheets(await basisWorkbook(db));
    const grid = (n: string) => sheets.find((s) => s.name === n)!.grid;
    // 도어를 맨 앞(차례 0), 앞범퍼에 세부 부위 더하기
    const parts = grid(SHEETS.parts);
    parts.find((r) => r[1] === "l_f_door")![0] = 0;
    parts.find((r) => r[1] === "f_bumper")![6] = "범퍼 스커트";
    // 같은 번호 안: 도장을 맨 앞
    grid(SHEETS.cats).find((r) => r[1] === "paint")![0] = 0;
    // 계산 비율: 부분 도장 60%, 몰딩 낱말에 '엠블럼' 더하기
    const calc = grid(SHEETS.calc);
    calc.find((r) => String(r[0]).startsWith("부분 도장"))![1] = "60%";
    const mw = calc.find((r) => String(r[0]).startsWith("몰딩"))!;
    mw[1] = `${mw[1]}, 엠블럼`;
    // 같이 넣는 작업: 첫 규칙 끄기, 둘째 줄 지우기(엑셀에서 뺌), 새 규칙 더하기, 모르는 코드
    const det = grid(SHEETS.detach);
    det[1][0] = "X";
    det.splice(2, 1);
    det.push(["O", "l_f_door", "", "l_mirror", "", "O", ""]);
    det.push(["O", "l_f_door", "", "nope", "", "O", ""]);
    const file = writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.grid })));
    const ch = await stageBasisImport(db, owner(), file, "고친.xlsx", now);
    const by = (id: string) => ch.find((c) => c.id === id);
    expect(by("partOrder")?.what).toMatch(/부위 차례/);
    expect(by("sub-f_bumper")?.after).toBe("범퍼 스커트");
    expect(by("catOrder")?.after).toMatch(/^도장/);
    expect(by("calc-spotPct")).toMatchObject({ before: "50%", after: "60%" });
    expect(by("calc-moldingWords")?.after).toMatch(/엠블럼$/);
    expect(by("calc-innerPct")).toBeUndefined();
    expect(ch.filter((c) => c.id.startsWith("det-del-")).length).toBe(0); // 처음 규칙은 엑셀에서 빼도 지우기로 보이지 않는다(대표 2026-12-16)
    expect(ch.some((c) => c.skip && /모르는 부위 코드/.test(c.skip))).toBe(true);
    expect((await loadBasis(db)).partOrder[0]).toBe("f_bumper"); // 아직 그대로

    const pick = ch.filter((c) => !c.skip && !c.id.startsWith("det-del-")).map((c) => c.id);
    expect(await applyBasisImport(db, owner(), pick, now)).toBe(pick.length);
    const b = await loadBasis(db);
    expect(b.partOrder[0]).toBe("l_f_door");
    expect(b.catOrder[0]).toBe("paint");
    expect(b.calc.spotPct).toBe(60);
    expect(b.calc.moldingWords).toContain("엠블럼");
    expect((await loadSubParts(db)).f_bumper).toEqual(["범퍼 스커트"]);
    const { rules } = await loadDetachRules(db);
    expect(rules.length).toBe(15); // 처음 14개(엑셀에 안 싣는 도어 세트·포터·미러·범퍼 작은 부품 9개 포함) (처음 규칙은 지우지 않음) + 새 규칙 1
    expect(rules[0].on).toBe(false);
    expect(rules.some((r) => r.paint === "l_f_door" && r.detach.join() === "l_mirror")).toBe(true);
    expect(await pendingBasisImport(db)).toBeNull();
  });

  it("대표만 올린다, 견적 기준 엑셀이 아니면 막는다", async () => {
    await expect(stageBasisImport(db, { id: ids.manager, roles: ["plant_manager"] }, await basisWorkbook(db), "a.xlsx", now)).rejects.toThrow(/대표/);
    await expect(stageBasisImport(db, owner(), writeXlsx([{ name: "Sheet1", rows: [["a"]] }]), "a.xlsx", now)).rejects.toThrow(/견적 기준 엑셀이 아닙니다/);
  });
});
