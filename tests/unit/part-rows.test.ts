import { describe, expect, it } from "vitest";
import { partRows } from "@/modules/repair/parts-task";

const c = (id: string, part: string | null, process: string, rscPart?: number | null) => ({ id, part, process, rscPart });

describe("파츠 줄 나누기(같은 이름 파츠)", () => {
  it("이름이 하나면 예전처럼 한 줄", () => {
    const r = partRows([c("1", "차체", "detach"), c("2", "차체", "assemble"), c("3", "뒷범퍼", "assemble")]);
    expect(r.map((x) => x.name).sort()).toEqual(["뒷범퍼", "차체"].sort());
    expect(r.find((x) => x.name === "차체")!.cells.map((x) => x.id)).toEqual(["1", "2"]);
  });
  it("관제 파츠 번호로 '도어캐치 ①·②' 나눔(107서2553)", () => {
    const r = partRows([c("a", "도어캐치", "detach", 27688), c("b", "도어캐치", "assemble", 27688), c("d", "도어캐치", "detach", 27689), c("e", "도어캐치", "assemble", 27689)]);
    expect(r.map((x) => x.name)).toEqual(["도어캐치 ①", "도어캐치 ②"]);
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
    expect(r.map((x) => x.name)).toEqual(["도어캐치 ①", "도어캐치 ②"]);
  });
  it("파츠 없는 칸은 '차 전체'", () => {
    expect(partRows([c("a", null, "outsource")])[0].name).toBe("차 전체");
  });
});
