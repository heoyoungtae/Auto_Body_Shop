// 입고 전 예상 견적(대표 2026-12-07): 입고 뒤 정식 견적과 같은 금액인지, 아무것도 저장하지 않는지
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { consultation, estimate, estimateLine, policySetting, portalOrder } from "@/db/schema";
import { createBusinessCustomer, type BusinessInput } from "@/modules/customer/service";
import { importTechbayOrders, techbayClient, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { confirmTechbayCheck } from "@/modules/partner/techbay-check";
import type { PolicyKey } from "@/modules/platform/policy";
import { startRepair } from "@/modules/repair/service";
import { runTechbayFast } from "@/modules/repair/techbay-fast";
import { techbayOrderPreviews, techbayPreview } from "@/modules/partner/techbay-preview";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-10T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const turnOn = (key: PolicyKey) => db.insert(policySetting).values({ key, value: 1, effectiveFrom: "2000-01-02", reason: "시험: 간소화 켬", changedBy: ids.owner });
const biz = (over: Partial<BusinessInput> = {}): BusinessInput => ({ bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "", ...over });

/** 테크베이 흉내: ord3(조 앞 범퍼 부분도색·조 앞 휀다 가니시 도색·운 뒤 도어 판금) */
function fakeTechbay() {
  return (async (url: string) => {
    const u = String(url);
    const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (u.includes("/reconditioning_orders/?")) return json({ results: [{ hash_id: "ord3" }], next: null });
    if (u.includes("/reconditioning_orders/ord3/"))
      return json({ car: { car_number: "26허7952", model_part_name: "현대 싼타페 (MX5) (23년~현재)", year: 2024, mileage: 9000, exterior_description: "회색" }, groups: [{ type_display: "판금/도색", items: [{ content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { content: "조 앞 휀다 가니시 긁힘 다수 - 도색" }, { content: "운 뒤 도어 찍힘 - 판금" }] }], memo: "" });
    return json({}, {}, 404);
  }) as unknown as typeof fetch;
}

/** 테크베이 주문 → 확인 화면 마침 → 입고 시작(입고 점검 중 수리 건) */
async function techbayRo(skip: Record<number, { skip: true }> = {}, stopBefore = false) {
  const f = fakeTechbay();
  await techbayRequestCode(db, advisor(), "010-1234-5678", f);
  await techbayLogin(db, advisor(), "123456", f, now);
  const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz() });
  const [made] = await importTechbayOrders(db, advisor(), cid, ["ord3"], f, now);
  if (stopBefore) return made.consultId;
  await confirmTechbayCheck(db, advisor(), made.consultId, skip, [], now);
  const { id } = await startRepair(db, ids.advisor, made.consultId, now);
  return id;
}

describe("입고 전 예상 견적", () => {
  it("읽어 온 상담에서 요청 줄마다 금액을 내고, 아무것도 저장하지 않는다", async () => {
    const cid = await techbayRo({}, true);
    const before = { o: await db.select().from(portalOrder), c: await db.select().from(consultation), e: await db.select().from(estimateLine) };
    const p = await techbayPreview(db, cid, now);
    expect(p).not.toBeNull();
    expect(p!.reqs).toHaveLength(3);
    expect(p!.checked).toBe(false);
    expect(p!.total).toBeGreaterThan(0);
    expect(p!.total).toBe(p!.labor + p!.vat);
    expect({ o: await db.select().from(portalOrder), c: await db.select().from(consultation), e: await db.select().from(estimateLine) }).toEqual(before);
  });

  it("입고 뒤 정식 견적 합계와 같다(같은 날 단가)", async () => {
    await turnOn("simple.techbay_fast");
    const f = fakeTechbay();
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const custId = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz() });
    const [made] = await importTechbayOrders(db, advisor(), custId, ["ord3"], f, now);
    const p = await techbayPreview(db, made.consultId, now);
    await confirmTechbayCheck(db, advisor(), made.consultId, {}, [], now);
    const { id } = await startRepair(db, ids.advisor, made.consultId, now);
    const r = await runTechbayFast(db, advisor(), id, now);
    const [e] = await db.select().from(estimate).where(eq(estimate.id, r.estimateId!));
    expect(p!.total).toBe(e.totalWon);
    // 확인을 마친 뒤에는 확인 결과로 계산한다
    expect((await techbayPreview(db, made.consultId, now))!.checked).toBe(true);
  });

  it("읽기 전 상품화접수 주문도 같은 금액으로 미리 본다(상담을 만들지 않음)", async () => {
    const f = fakeTechbay();
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const custId = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz() });
    const { rows } = await (await techbayClient(db, ids.advisor, f)).orders(() => false, "requested");
    const pre = await techbayOrderPreviews(db, custId, rows, now);
    expect(await db.select().from(consultation)).toHaveLength(0);
    const [made] = await importTechbayOrders(db, advisor(), custId, ["ord3"], f, now);
    expect(pre.get("ord3")!.total).toBe((await techbayPreview(db, made.consultId, now))!.total);
  });
});
