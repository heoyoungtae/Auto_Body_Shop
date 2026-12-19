import { describe, expect, it } from "vitest";
import { partRows, rscShort } from "@/modules/repair/parts-task";
import { dupDetach, partStillOff } from "@/modules/repair/work";
import { rscTagsOf } from "@/modules/repair/rsc-part-tags";

const c = (id: string, part: string | null, process: string, rscPart?: number | null, rscTag?: string | null) => ({ id, part, process, rscPart, rscTag });

describe("파츠 줄 나누기(같은 이름 파츠)", () => {
  it("앱에만 기타 부품 칸은 이름이 같은 관제 기타 부품 줄에 끼우지 않음(372거3960)", () => {
    const r = partRows([c("1", "기타 부품", "detach", 29229), c("2", "기타 부품", "paint", 29229), c("3", "기타 부품", "parts", null, "엠블럼"), c("4", "앞범퍼", "detach", 5), c("5", "앞범퍼", "putty", null)]);
    expect(r.map((x) => [x.name, x.cells.map((y) => y.id)])).toEqual([
      ["앞범퍼", ["4", "5"]],
      ["기타 부품 #1", ["1", "2"]],
      ["기타 부품 #2", ["3"]],
    ]);
  });
  it("이름이 하나면 예전처럼 한 줄", () => {
    const r = partRows([c("1", "차체", "detach"), c("2", "차체", "assemble"), c("3", "뒷범퍼", "assemble")]);
    expect(r.map((x) => x.name).sort()).toEqual(["뒷범퍼", "차체"].sort());
    expect(r.find((x) => x.name === "차체")!.cells.map((x) => x.id)).toEqual(["1", "2"]);
  });
  it("관제 파츠 번호로 '도어캐치 #1·#2' 나눔(107서2553)", () => {
    const r = partRows([c("a", "도어캐치", "detach", 27688), c("b", "도어캐치", "assemble", 27688), c("d", "도어캐치", "detach", 27689), c("e", "도어캐치", "assemble", 27689)]);
    expect(r.map((x) => x.name)).toEqual(["도어캐치 #1", "도어캐치 #2"]);
    expect(r[0].cells.map((x) => x.id)).toEqual(["a", "b"]);
    expect(r[1].cells.map((x) => x.id)).toEqual(["d", "e"]);
    expect(new Set(r.map((x) => x.key)).size).toBe(2);
  });
  it("관제 번호를 모르는 칸은 그 작업이 빈 줄에 차례대로", () => {
    const r = partRows([c("a", "도어캐치", "detach", 1), c("b", "도어캐치", "detach", 2), c("x", "도어캐치", "assemble"), c("y", "도어캐치", "assemble")]);
    expect(r).toHaveLength(2);
    expect(r[0].cells.map((x) => x.id)).toEqual(["a", "x"]);
    expect(r[1].cells.map((x) => x.id)).toEqual(["b", "y"]);
  });
  it("번호 없는 같은 이름 칸 둘도 두 줄", () => {
    const r = partRows([c("a", "도어캐치", "assemble"), c("b", "도어캐치", "assemble")]);
    expect(r.map((x) => x.name)).toEqual(["도어캐치 #1", "도어캐치 #2"]);
  });
  it("같은 관제 파츠에 같은 작업 칸이 둘이면 숨기지 않고 줄을 나눔(252오7071 앞범퍼 탈착 둘)", () => {
    const r = partRows([c("a", "앞범퍼", "detach", 5), c("b", "앞범퍼", "putty", 5), c("x", "앞범퍼", "detach", 5)]);
    expect(r.map((x) => x.name)).toEqual(["앞범퍼 #1", "앞범퍼 #2"]);
    expect(r.flatMap((x) => x.cells.map((y) => y.id)).sort()).toEqual(["a", "b", "x"]);
  });
  it("파츠 없는 칸은 '차 전체'", () => {
    expect(partRows([c("a", null, "outsource")])[0].name).toBe("차 전체");
  });
  it("관제 #번호는 관제 파츠 번호 차례, 줄마다 맡은 요청 글(10라0363 실제 관제 응답)", () => {
    // 칸 차례가 관제 번호와 달라도(#2 칸이 먼저) 관제처럼 27838=#1, 27841=#2, 27842=#3
    const r = partRows([
      c("p", "기타 부품", "parts", 27841, "앞 범퍼 하단 일체형 클래딩"),
      c("a", "기타 부품", "detach", 27842, "조수석 뒤 도어 클래딩"),
      c("b", "기타 부품", "detach", 27838, "뒤 범퍼 하단 일체형 클래딩"),
      c("x", "앞범퍼", "detach", 27840, "조수석 앞 범퍼"),
    ]);
    const etc = r.filter((x) => x.part === "기타 부품");
    expect(etc.map((x) => [x.name, x.tag])).toEqual([
      ["기타 부품 #1", "뒤 범퍼 하단 일체형 클래딩"],
      ["기타 부품 #2", "앞 범퍼 하단 일체형 클래딩"],
      ["기타 부품 #3", "조수석 뒤 도어 클래딩"],
    ]);
    // 이름이 하나뿐인 파츠는 글을 붙이지 않는다
    expect(r.find((x) => x.part === "앞범퍼")!.tag).toBeNull();
  });
  it("요청 글 짧게·payload에서 파츠별 글", () => {
    expect(rscShort("뒤 범퍼 하단 일체형 클래딩(도색) - 한판도색")).toBe("뒤 범퍼 하단 일체형 클래딩");
    expect(rscShort("조수석 앞 범퍼 - 부분도색")).toBe("조수석 앞 범퍼");
    const m = rscTagsOf({
      rscItems: [
        { id: "2205756", content: "뒤 범퍼 하단 일체형 클래딩(도색) - 한판도색" },
        { id: "2205800", content: "조수석 뒤 도어 클래딩(도색) - 한판도색" },
      ],
      rscPartItems: { "27838": ["2205756"], "27842": ["2205800"], "27844": [] },
    });
    expect(m.get(27838)).toBe("뒤 범퍼 하단 일체형 클래딩");
    expect(m.get(27842)).toBe("조수석 뒤 도어 클래딩");
    expect(m.has(27844)).toBe(false);
  });
});

describe("떼어 놓은 파츠의 두 번째 탈착(대표 2026-12-16 252오7071)", () => {
  const t = new Date("2026-12-16T00:17:00Z");
  const cell = (id: string, process: string, ended: boolean, started = ended) => ({ id, part: "앞범퍼", process, startedAt: started ? t : null, endedAt: ended ? t : null, lineIds: [id], stdMinutes: 10 });
  it("탈착 끝·부착 전이면 끝난 탈착 칸에 붙이고, 시작 전 탈착은 합칠 대상", () => {
    const cells = [cell("d1", "detach", true), cell("a1", "assemble", false), cell("d2", "detach", false)];
    expect(partStillOff(cells, "앞범퍼")?.id).toBe("d1");
    expect(dupDetach(cells).map((x) => [x.keep.id, x.drop.map((y) => y.id)])).toEqual([["d1", ["d2"]]]);
  });
  it("다시 단 뒤 새 부착 칸까지 있으면(다시 떼는 작업) 새 탈착은 따로 둔다", () => {
    const cells = [cell("d1", "detach", true), cell("a1", "assemble", true), cell("d2", "detach", false), cell("a2", "assemble", false)];
    expect(partStillOff(cells, "앞범퍼")).toBeUndefined();
    expect(dupDetach(cells)).toEqual([]);
  });
  it("부착까지 다 끝났는데 시작 전 탈착만 남았으면 숨은 칸 → 합침(관제에서 다 끝낸 252오7071)", () => {
    const cells = [cell("d1", "detach", true), cell("a1", "assemble", true), cell("d2", "detach", false)];
    expect(dupDetach(cells).map((x) => [x.keep.id, x.drop.map((y) => y.id)])).toEqual([["d1", ["d2"]]]);
  });
  it("두 번째 탈착을 이미 시작했으면 건드리지 않음", () => {
    expect(dupDetach([cell("d1", "detach", true), cell("d2", "detach", false, true)])).toEqual([]);
  });
});
