// 홈페이지 주소 나누기: 직원 화면 폴더 목록(STAFF_BASES)이 src/app 폴더와 맞는지, 없는 주소는 홈페이지 '없는 쪽'으로 가는지
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { routeFor, SITE_MISSING, STAFF_BASES } from "@/modules/site/rules";

const APP = join(process.cwd(), "src/app");
// 손님 화면·홈페이지 자체 폴더(홈페이지 주소에서 그대로 열림) — STAFF_BASES 에 넣지 않는다
const PUBLIC = new Set(["site", "my", "estimate", "consent", "confirm", "survey", "verify", "brand"]);

describe("홈페이지 주소 나누기", () => {
  it("src/app 의 직원 화면 폴더는 모두 STAFF_BASES 에 있다", () => {
    const dirs = readdirSync(APP).filter((d) => !d.startsWith("_") && statSync(join(APP, d)).isDirectory() && !PUBLIC.has(d));
    expect([...STAFF_BASES].sort()).toEqual(dirs.sort());
  });
  it("직원 화면은 앱으로, 잘못 친 주소는 없는 쪽으로", () => {
    for (const p of ["/car/sedan.svg", "/sw.js"]) expect(routeFor(p, true), p).toEqual({ kind: "pass" });
    for (const p of ["/repairs", "/repairs/abc", "/login", "/settings/site", "/api/server-agent"]) expect(routeFor(p, true), p).toEqual({ kind: "app" });
    for (const p of ["/nope-404", "/abc/def", "/aboutt", "/servicess"]) expect(routeFor(p, true), p).toEqual({ kind: "rewrite", to: SITE_MISSING });
    expect(routeFor("/nope-404", false)).toEqual({ kind: "pass" });
  });
});
