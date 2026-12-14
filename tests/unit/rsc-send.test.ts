// 관제 보내기(대표 2026-12-10): 관제 화면과 같은 요청(시작=잡기, 끝=다음 자리 묻고 완료, 대기=잡기 풀기)
import { describe, expect, it } from "vitest";
import { createRsc } from "@/modules/partner/rsc";
import { sameLoc } from "@/modules/repair/tablet-rsc";

function fake() {
  const calls: { m: string; path: string; body: unknown }[] = [];
  const f = (async (u: string, init?: RequestInit) => {
    const url = new URL(u);
    const path = url.pathname + url.search;
    calls.push({ m: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === "/api/auth/login") return Response.json({ token: "t" });
    if (url.pathname.endsWith("/next-locations")) return Response.json({ default_location_id: 9, candidates: [{ id: 9, name: "도장룸#1" }] });
    if (url.pathname === "/api/users/workers") return Response.json({ me: { id: 42, display_name: "김은주" }, departments: [] });
    if (url.pathname === "/api/admin/locations") return Response.json([{ id: 3, name: "샌딩룸 #12-1" }]);
    return Response.json({});
  }) as typeof fetch;
  let tok: string | null = null;
  const rsc = createRsc({ fetch: f, url: "https://rsc.example.com", vendorId: 228, username: "a", password: "b", getToken: async () => tok, putToken: async (t) => void (tok = t) });
  return { rsc, calls };
}

describe("관제 보내기", () => {
  it("시작·끝·대기 요청 모양", async () => {
    const { rsc, calls } = fake();
    expect(await rsc.locations()).toEqual([{ id: 3, name: "샌딩룸 #12-1" }]);
    await rsc.claim(11, 3);
    expect(await rsc.finish(11, 77, 5, 1)).toBe(9);
    await rsc.unclaim(11);
    const w = calls.filter((c) => c.m !== "GET" && !c.path.startsWith("/api/auth"));
    expect(w).toEqual([
      { m: "POST", path: "/api/movements?vendor_id=228", body: { part_ids: [11], to_location_id: 3, move_status: "이동완료", claim: true } },
      { m: "PATCH", path: "/api/parts/11/tasks/77?vendor_id=228", body: { status: "완료", to_location_id: 9 } },
      { m: "POST", path: "/api/parts/11/unclaim?vendor_id=228", body: {} },
    ]);
    expect(calls.some((c) => c.path === "/api/parts/11/next-locations?completing_task_type_id=5&vendor_id=228")).toBe(true);
  });
  it("대신 끝냄: 잡지 않고 작업자 번호를 붙여 끝(관제 화면 남이 잡은 파츠 '완료'와 같음)", async () => {
    const { rsc, calls } = fake();
    expect(await rsc.myWorkerId()).toBe(42);
    await rsc.finish(11, 77, 5, 1, 42);
    const w = calls.filter((c) => c.m !== "GET" && !c.path.startsWith("/api/auth"));
    expect(w).toEqual([{ m: "PATCH", path: "/api/parts/11/tasks/77?vendor_id=228", body: { status: "완료", to_location_id: 9, worker_id: 42 } }]);
    expect(calls.some((c) => c.path.startsWith("/api/users/workers"))).toBe(true);
  });
  it("이어서 작업: 작업자 변경(관제 작업 보드와 같은 요청)", async () => {
    const { rsc, calls } = fake();
    await rsc.reassign(11, 77, 42);
    expect(calls.filter((c) => c.m === "PATCH")).toEqual([{ m: "PATCH", path: "/api/parts/11/tasks/77?vendor_id=228", body: { edit_action: "reassign_worker", edit_worker_id: 42 } }]);
  });
  it("자리 이름은 띄어쓰기·대소문자 무시", () => {
    expect(sameLoc("샌딩룸#12-1", "샌딩룸 #12-1")).toBe(true);
    expect(sameLoc("A구역", "a 구역")).toBe(true);
    expect(sameLoc("도장룸#1", "도장룸#2")).toBe(false);
  });
});
