// 보관함 목록 빠짐 검사(빠른 검사에서 1~2분 안에 알리려고 단위 시험으로 둠, 2026-12-11)
// 조회줄 목록(LISTS)을 새로 만들면 기록 보관함(ARCHIVE)에도 넣어야 한다
import { describe, expect, it } from "vitest";
import { ARCHIVE } from "@/modules/listq/archive";
import { LISTS } from "@/modules/listq/registry";

describe("기록 보관함 목록", () => {
  it("조회줄 목록은 모두 보관함에 들어 있고, 보관함에만 있는 것은 없다", () => {
    const archive = new Set(ARCHIVE.map((a) => a.key));
    for (const k of Object.keys(LISTS)) expect(archive.has(k), `목록 '${k}' 이 src/modules/listq/archive.ts ARCHIVE 에 없습니다`).toBe(true);
    expect(archive).toEqual(new Set(Object.keys(LISTS)));
  });
});
