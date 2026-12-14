import { describe, expect, it } from "vitest";
import { allowedHost, callCounts, cleanBase, fillPath, keyOfPath, missingPaths, noteCall, pathCandidate, pathProblem, pathsOf, resetCounts, scanBundle, scriptsOf, TB_PATHS } from "@/modules/partner/endpoints";

// 2026-12-12 상품화 앱 화면 프로그램 파일(index-l6zDAYDa.js)에서 실제로 읽은 토막과 같은 모양
const TB_JS =
  'cae=`https://car-purchase-test-api.prnd.co.kr/test_servers/`,lae=`__prnd_car-purchase-admin_testServerBaseURL`,X9=`https://car-purchase-api.prnd.co.kr`;sae({slots:[`url`],currentServer:{url:X9}});' +
  "axiosInstance:RY({base:new URL(`/reconditioning/`,X9).toString()});" +
  "a.post(`/login/`,t);a.post(`/phone_number_verifications/request/`,t);a.get(`/reconditioning_orders/`,{params:e});a.get(`/reconditioning_orders/${e}/`);" +
  "a.post(`/reconditioning_orders/${e}/complete_reception/`,t);a.post(`/reconditioning_orders/${e}/complete/`,t);a.get(`/reconditioning_orders/${e}/maintenance_statement/`);" +
  "a.post(`/car_media_files/`,t);a.post(`/car_media_files/${e}/complete_upload/`);a.get(`/car_media_files/${e}/process/${t}/`);a.get(`/reconditioning_orders_counts/`);";
// 관제 화면 프로그램: "/api" 아래 상대 경로
const RSC_JS =
  'gRe="/api";fetch("/api/auth/login");vt.get(`/vehicles/search?${i}`);vt.get(`/vehicles/${e}`);vt.get("/admin/locations");vt.post("/movements",t);vt.get(`/parts/${e}/next-locations`);vt.patch(`/parts/${e}/tasks/${t}`,n);vt.post(`/parts/${t}/unclaim`,{});vt.get("/kanban");vt.get("/admin/auth/me",{skipVendor:!0});vt.get("/users/workers");';

describe("주소 바뀜 대처: 프로그램 파일 읽기", () => {
  it("상품화 데이터 주소는 new URL(경로, 주소변수)에서 읽는다(시험 서버 주소는 섞지 않음)", () => {
    const s = scanBundle(TB_JS);
    expect(s.bases).toEqual(["https://car-purchase-api.prnd.co.kr/reconditioning"]);
    expect(missingPaths("tb", pathsOf("tb", {}), s.paths)).toEqual([]);
  });
  it("관제는 /api 를 떼고도 경로를 찾는다", () => {
    expect(missingPaths("rsc", pathsOf("rsc", {}), scanBundle(RSC_JS).paths)).toEqual([]);
  });
  it("주소가 바뀐 새 프로그램이면 새 주소를 돌려준다", () => {
    const s = scanBundle(TB_JS.replace("car-purchase-api.prnd.co.kr", "recon-api.prnd.co.kr"));
    expect(s.bases).toEqual(["https://recon-api.prnd.co.kr/reconditioning"]);
  });
  it("없어진 경로의 후보는 새로 생긴 것이 딱 하나일 때만", () => {
    const before = scanBundle(TB_JS).paths;
    const after = scanBundle(TB_JS.replace("/complete_reception/", "/receive/")).paths;
    expect(missingPaths("tb", pathsOf("tb", {}), after)).toEqual(["reception"]);
    expect(pathCandidate("tb", "reception", after, before)).toBe("/reconditioning_orders/{id}/receive/");
    const two = scanBundle(TB_JS.replace("/complete_reception/", "/receive/") + "a.post(`/reconditioning_orders/${e}/accept/`)").paths;
    expect(pathCandidate("tb", "reception", two, before)).toBeNull();
  });
  it("관제 경로 후보는 /api 를 붙여 돌려준다", () => {
    const before = scanBundle(RSC_JS).paths;
    const after = scanBundle(RSC_JS.replace("/unclaim`", "/release`")).paths;
    expect(pathCandidate("rsc", "unclaim", after, before)).toBe("/api/parts/{id}/release");
  });
  it("화면 페이지에서는 허용 도메인 안 프로그램 파일만", () => {
    const html = '<script src="https://static.hotjar.com/c/h.js"></script><script type="module" src="/assets/index-l6zDAYDa.js"></script>';
    expect(scriptsOf(html, "https://techbay-reconditioning.prnd.co.kr/login", "prnd.co.kr")).toEqual(["https://techbay-reconditioning.prnd.co.kr/assets/index-l6zDAYDa.js"]);
  });
});

describe("주소·경로 검사", () => {
  it("허용 도메인", () => {
    expect(allowedHost("https://a.prnd.co.kr/x", "prnd.co.kr")).toBe(true);
    expect(allowedHost("https://prnd.co.kr.evil.com", "prnd.co.kr")).toBe(false);
    expect(allowedHost("https://xprnd.co.kr", "prnd.co.kr")).toBe(false);
  });
  it("데이터 주소는 https 만, 끝 / 뗌", () => {
    expect(cleanBase("https://car-purchase-api.prnd.co.kr/reconditioning/")).toBe("https://car-purchase-api.prnd.co.kr/reconditioning");
    expect(cleanBase("http://x.prnd.co.kr")).toBeNull();
    expect(cleanBase("https://x.prnd.co.kr/?a=1")).toBeNull();
  });
  it("경로 칸은 처음 값과 같아야 한다", () => {
    expect(pathProblem("tb", "order", "/orders/{id}/")).toBeNull();
    expect(pathProblem("tb", "order", "/orders/")).toMatch(/칸/);
    expect(pathProblem("tb", "order", "https://x/orders/{id}/")).toMatch(/\//);
    expect(pathsOf("tb", { order: "/orders/", list: "/orders/" }).order).toBe(TB_PATHS.order);
  });
  it("채우기와 어느 경로인지 찾기", () => {
    const p = pathsOf<string>("tb", {}) as Record<string, string>;
    expect(fillPath(p.mediaProc, { id: 7, task: "a b" })).toBe("/car_media_files/7/process/a%20b/");
    expect(keyOfPath(p, "/reconditioning_orders/abc/complete/")).toBe("complete");
    expect(keyOfPath(p, "/reconditioning_orders/?status=requested&page=1")).toBe("list");
    expect(keyOfPath(p, "/reconditioning_orders/abc/")).toBe("order");
  });
  it("잇달아 실패 세기: 연결 실패·404만, 다른 답이 오면 0", () => {
    resetCounts();
    noteCall("tb", { net: true });
    noteCall("tb", { status: 404, key: "complete" });
    expect(callCounts("tb").fails).toBe(2);
    expect(callCounts("tb").notFound).toEqual({ complete: 1 });
    noteCall("tb", { status: 500 });
    expect(callCounts("tb").fails).toBe(2);
    noteCall("tb", { status: 401 });
    expect(callCounts("tb").fails).toBe(0);
    resetCounts();
  });
});
