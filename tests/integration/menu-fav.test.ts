// ☆ 자주 쓰는 메뉴는 계정별 서버 저장(대표 2026-12-05)
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { clearMenuUse, loadMenuFav, loadMenuUse, normMenuFav, recordMenuUse, saveMenuFav, saveMenuFavPrefs } from "@/modules/platform/menu-fav";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});

describe("☆ 메뉴 계정 저장", () => {
  it("저장한 적 없으면 null, 저장하면 어느 기기에서나 같은 값", async () => {
    expect(await loadMenuFav(db, ids.owner)).toBeNull();
    await saveMenuFav(db, ids.owner, ["/repairs", "/customers"]);
    expect((await loadMenuFav(db, ids.owner))?.hrefs).toEqual(["/repairs", "/customers"]);
    expect(await loadMenuFav(db, ids.advisor)).toBeNull();
  });
  it("모두 빼도 빈 목록으로 남아 예전 기기 값을 다시 옮기지 않는다", async () => {
    await saveMenuFav(db, ids.owner, ["/repairs"]);
    await saveMenuFav(db, ids.owner, []);
    expect((await loadMenuFav(db, ids.owner))?.hrefs).toEqual([]);
  });
  it("앱 안 주소만, 겹침 없이, 최대 8개", () => {
    expect(normMenuFav(["/a", "/a", "https://x", "//evil", 3, "/b"])).toEqual(["/a", "/b"]);
    expect(normMenuFav(Array.from({ length: 10 }, (_, i) => `/m${i}`))).toHaveLength(8);
    expect(normMenuFav("x")).toEqual([]);
  });
});

describe("☆ 메뉴 빈도순(대표 2026-12-05)", () => {
  it("📌 고정·차례 방식은 주소를 고쳐도 남고, 빠진 메뉴의 고정은 지운다", async () => {
    await saveMenuFav(db, ids.owner, ["/repairs", "/customers"]);
    await saveMenuFavPrefs(db, ids.owner, { pins: ["/customers"], order: "manual" });
    expect(await loadMenuFav(db, ids.owner)).toEqual({ hrefs: ["/repairs", "/customers"], pins: ["/customers"], order: "manual" });
    await saveMenuFav(db, ids.owner, ["/repairs"]);
    expect(await loadMenuFav(db, ids.owner)).toEqual({ hrefs: ["/repairs"], pins: [], order: "manual" });
    await saveMenuFavPrefs(db, ids.owner, { order: null });
    expect((await loadMenuFav(db, ids.owner))?.order).toBeNull();
  });
  it("예전 모양(주소만)도 읽는다", async () => {
    await saveMenuFav(db, ids.owner, ["/repairs"]);
    expect(await loadMenuFav(db, ids.owner)).toEqual({ hrefs: ["/repairs"], pins: [], order: null });
  });
  it("메뉴를 열면 계정별로 횟수를 센다", async () => {
    const t = new Date("2026-12-05T09:00:00Z");
    await recordMenuUse(db, ids.owner, "/repairs", t);
    await recordMenuUse(db, ids.owner, "/repairs", t);
    const u = await loadMenuUse(db, ids.owner);
    expect(u["/repairs"]).toMatchObject({ n: 2, s: 2 });
    expect(await loadMenuUse(db, ids.advisor)).toEqual({});
    await clearMenuUse(db, ids.owner);
    expect(await loadMenuUse(db, ids.owner)).toEqual({});
  });
});
