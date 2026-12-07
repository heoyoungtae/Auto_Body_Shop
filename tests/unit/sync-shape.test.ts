// 상품화 앱·관제 응답 모양 검사(대표 2026-12-07 "예고 없는 업데이트 대비")
import { describe, expect, it } from "vitest";
import { rscDetailShape } from "@/modules/partner/rsc";
import { techbayDetailShape, techbayListShape } from "@/modules/partner/techbay";
import { canonTasks } from "@/modules/partner/rsc-follow";

const car = {
  id: 1,
  created_at: "2026-12-07T00:00:00Z",
  task_events: [],
  parts: [{ part_type: { name: "앞범퍼" }, assigned_tasks: [{ id: 9, task_type: { name: "탈착" } }] }],
};

describe("rscDetailShape", () => {
  it("평소 모양이면 문제없음", () => {
    expect(rscDetailShape(car)).toEqual({ stop: [], warn: [] });
  });
  it("꼭 필요한 칸이 없으면 멈춤", () => {
    const r = rscDetailShape({ ...car, parts: [{ part: "앞범퍼", tasks: [] }] });
    expect(r.stop).toEqual(["parts[].part_type.name", "parts[].assigned_tasks"]);
    expect(rscDetailShape({ id: 1 }).stop).toContain("parts");
  });
  it("작업 기록·생긴 때가 없으면 알림만", () => {
    const { task_events: _e, created_at: _c, ...rest } = car;
    const r = rscDetailShape(rest);
    expect(r.stop).toEqual([]);
    expect(r.warn).toEqual(["task_events", "created_at"]);
  });
});

describe("techbay 모양", () => {
  it("상세", () => {
    expect(techbayDetailShape({ status: "requested", groups: [{ items: [{ content: "앞범퍼 도색" }] }] })).toEqual([]);
    expect(techbayDetailShape({ status: "requested", groups: [{ list: [] }] })).toEqual(["groups[].items"]);
    expect(techbayDetailShape({ groups: [{ items: [{ text: "x" }] }], car: { number: "1" } })).toEqual(["groups[].items[].content", "car.car_number"]);
  });
  it("목록", () => {
    expect(techbayListShape({ results: [] })).toEqual([]);
    expect(techbayListShape({ results: [{ hash_id: "a", car: { car_number: "12가3456" } }] })).toEqual([]);
    expect(techbayListShape({ data: [] })).toEqual(["results"]);
    expect(techbayListShape([{ id: 1, car: {} }])).toEqual(["hash_id"]);
    expect(techbayListShape({ results: [{ hash_id: "a" }] })).toEqual([]);
  });
});

describe("canonTasks", () => {
  it("아는 이름은 그대로, 대응표에 있는 새 이름은 바꾸고, 모르는 이름은 알린다", () => {
    const r = canonTasks([{ name: "탈착" }, { name: "도장" }, { name: "광택2" }, { name: "광택2" }], { 도장: ["color", "paint"] });
    expect(r.tasks.map((t) => t.name)).toEqual(["탈착", "조색/도장", "광택2", "광택2"]);
    expect(r.unknown).toEqual(["광택2"]);
  });
});
