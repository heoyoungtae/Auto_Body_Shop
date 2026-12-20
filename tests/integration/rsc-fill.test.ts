// 입고완료 뒤 관제에서 차량 정보 채우기(대표 2026-12-04 "제안대로 모두 만들기"): 테크베이 주문 → 관제 읽기 → 빈 칸 채움·알림
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { consultation, notification, vehicle, vehicleColor, vehicleColorModel } from "@/db/schema";
import { vehicleById } from "@/modules/customer/colors";
import { createBusinessCustomer } from "@/modules/customer/service";
import { importTechbayOrders, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { rscFillTick, rscInfo, rscSettings } from "@/modules/partner/rsc-service";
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
const now = new Date("2026-12-04T08:30:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
/** 상품화 앱: 입고완료 주문 하나(외장 글에 코드 없음) */
const techbay = (async (url: string) => {
  const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
  if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
  if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
  if (u.startsWith("/reconditioning_orders/?")) return json({ results: [{ hash_id: "o1", requested_at: "2026-12-04T07:00:00" }], next: null });
  if (u === "/reconditioning_orders/o1/") return json({ status: "reception_completed", car: { car_number: "33보6677", model_part_name: "기아 카니발 (KA4)", year: 2016, exterior_description: "흰색" }, groups: [{ type: "painting", items: [{ content: "앞범퍼 - 부분도색" }] }], memo: "" });
  return json({}, {}, 404);
}) as unknown as typeof fetch;

/** 관제: 처음엔 차가 없다가(관제 접수 전), 다음 읽기에 생긴다 */
let rscHas = false;
const rscCalls: string[] = [];
const rsc = (async (url: string, init?: RequestInit) => {
  const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
  rscCalls.push(`${init?.method ?? "GET"} ${u.split("?")[0]}`);
  if (u === "/api/auth/login") return json({ token: "t1" });
  if (u.startsWith("/api/vehicles/search")) return json({ items: rscHas ? [{ vehicle: { id: 14350, car_number: "33보6677", status_group: "in_progress" } }] : [], next_cursor: null });
  if (u.startsWith("/api/vehicles/14350"))
    return json({
      id: 14350,
      car_number: "33보6677",
      color: "스노우 화이트 펄",
      color_code: "SWP",
      coat_type: "coat_3",
      gloss_type: "glossy",
      color_type: "metal_or_pearl",
      car_type: "국산",
      year: 2016,
      parts: [],
      order_links: [{ order_items: [{ content: "본네트 - 도색", tags: [{ reason: "데칼 자국" }] }], manager_memo: "12/05 (토) 까지 필히 반납 부탁드립니다." }],
    });
  return json({}, {}, 404);
}) as unknown as typeof fetch;

describe("관제에서 차량 정보 채우기", () => {
  it("입고완료 뒤 간격마다 읽어 빈 칸을 채우고, 추가 요청 항목은 알린다", async () => {
    await techbayRequestCode(db, advisor(), "010-1234-5678", techbay);
    await techbayLogin(db, advisor(), "123456", techbay, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "", taxEmail: "", payTerm: "next_day", payDay: 10, creditLimitWon: 0, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["o1"], techbay, now);
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });

    // 관제에 아직 없음 → 아무것도 안 바뀜
    await rscFillTick(db, now, rsc);
    const [cs] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    let v = (await vehicleById(db, cs.vehicleId!))!;
    expect(v.colorName).toBeNull();
    // 간격 안이면 다시 읽지 않음
    rscHas = true;
    const n = rscCalls.length;
    await rscFillTick(db, new Date(now.getTime() + 5 * 60_000), rsc);
    expect(rscCalls.length).toBe(n);
    // 10분 뒤: 채움
    await rscFillTick(db, new Date(now.getTime() + 10 * 60_000), rsc);
    v = (await vehicleById(db, cs.vehicleId!))!;
    expect(v).toMatchObject({ colorCode: "SWP", colorName: "스노우 화이트 펄", coat: 3, gloss: "glossy", colorKind: "metal", origin: "dom", year: 2016 });
    // 관제 도장 정보는 색상 코드 표 줄에 원래 값까지(대표 2026-12-18), 그 차종도 그 코드에 더해짐
    const [col] = await db.select().from(vehicleColor).where(eq(vehicleColor.id, v.colorId!));
    expect(col.rscRaw).toMatchObject({ color_code: "SWP", coat_type: "coat_3", color_type: "metal_or_pearl" });
    expect((await db.select().from(vehicleColorModel).where(eq(vehicleColorModel.colorId, col.id))).map((m) => m.model)).toEqual([v.model]);
    expect(v.options).not.toContain("paint3");
    const [cs2] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    expect(cs2.wantDate).toBe("2026-12-05");
    const notes = (await db.select().from(notification)).map((x) => x.title);
    expect(notes.some((t) => t.includes("추가 요청 항목: 본네트 - 도색"))).toBe(true);
    expect((await rscInfo(db)).filledCount).toBe(1);
    // 채운 차는 다시 읽지 않음, 쓰기 호출은 로그인뿐
    const m = rscCalls.length;
    await rscFillTick(db, new Date(now.getTime() + 30 * 60_000), rsc);
    expect(rscCalls.length).toBe(m);
    expect(rscCalls.filter((c) => !c.startsWith("GET"))).toEqual(["POST /api/auth/login"]);
  });
});
