// 차종 표 짝짓기(model-rules.ts matchCar): 제조사 → 차종(세대) → 부분변경(동력별)
import { describe, expect, it } from "vitest";
import { matchCar, powerOf, powerOfFuel, splitSrcName, type Table } from "@/modules/customer/model-rules";

const t: Table = {
  makers: [
    { id: "kia", name: "기아", aliases: ["KIA", "기아자동차"] },
    { id: "hd", name: "현대", aliases: ["현대자동차"] },
    { id: "kgm", name: "KG모빌리티", aliases: ["KG모빌리티(쌍용)", "쌍용"] },
  ],
  models: [
    { id: "um", makerId: "kia", name: "쏘렌토", gen: "UM", yearFrom: 2014, yearTo: 2020, aliases: [] },
    { id: "mq4", makerId: "kia", name: "쏘렌토", gen: "MQ4", yearFrom: 2020, yearTo: null, aliases: [] },
    { id: "ray", makerId: "kia", name: "레이", gen: "TAM", yearFrom: 2011, yearTo: null, aliases: [] },
    { id: "ioniq", makerId: "hd", name: "아이오닉", gen: "AE", yearFrom: 2016, yearTo: 2022, aliases: [] },
    { id: "ioniq6", makerId: "hd", name: "아이오닉 6", gen: "CE", yearFrom: 2022, yearTo: null, aliases: [] },
    { id: "g80", makerId: "hd", name: "G80", gen: "RG3", yearFrom: 2020, yearTo: null, aliases: [] },
    { id: "rexton", makerId: "kgm", name: "렉스턴 스포츠", gen: "Q200", yearFrom: 2018, yearTo: null, aliases: [] },
  ],
  fls: [
    { id: "um1", modelId: "um", name: "올 뉴 쏘렌토", yearFrom: 2014, yearTo: 2017, aliases: [] },
    { id: "um2", modelId: "um", name: "더 뉴 쏘렌토", yearFrom: 2017, yearTo: 2020, aliases: [] },
    { id: "mq1", modelId: "mq4", name: "쏘렌토", yearFrom: 2020, yearTo: 2023, aliases: [] },
    { id: "mq1h", modelId: "mq4", name: "쏘렌토 하이브리드", yearFrom: 2020, yearTo: 2023, aliases: [], power: "hev" },
    { id: "mq2", modelId: "mq4", name: "더 뉴 쏘렌토", yearFrom: 2023, yearTo: null, aliases: [] },
    { id: "ray2", modelId: "ray", name: "더 뉴 레이", yearFrom: 2017, yearTo: 2022, aliases: ["더 뉴 기아 레이"] },
    { id: "io1", modelId: "ioniq", name: "아이오닉", yearFrom: 2016, yearTo: 2019, aliases: [] },
  ],
};

describe("차종 짝짓기", () => {
  it("상품화 차 이름(판매 기간)으로 부분변경까지", () => {
    expect(matchCar({ srcName: "기아 더 뉴 쏘렌토 (17년~20년)" }, t)).toMatchObject({ modelId: "um", flId: "um2" });
    expect(matchCar({ srcName: "기아 더 뉴 쏘렌토 (23년~현재)" }, t)).toMatchObject({ modelId: "mq4", flId: "mq2" });
  });
  it("동력이 다르면 다른 부분변경", () => {
    expect(matchCar({ srcName: "기아 쏘렌토 하이브리드 (20년~23년)" }, t)).toMatchObject({ modelId: "mq4", flId: "mq1h" });
    expect(matchCar({ srcName: "기아 쏘렌토 (20년~23년)" }, t)).toMatchObject({ modelId: "mq4", flId: "mq1" });
  });
  it("관제 표기 제조사·연식으로 세대", () => {
    expect(matchCar({ maker: "KIA", model: "쏘렌토", year: 2016 }, t)).toMatchObject({ modelId: "um", flId: "um1" });
    expect(matchCar({ maker: "KG모빌리티(쌍용)", model: "렉스턴 스포츠", year: 2021 }, t)).toMatchObject({ modelId: "rexton" });
  });
  it("부분변경 다른 이름·앞말 속 제조사", () => {
    expect(matchCar({ maker: "기아", model: "더 뉴 기아 레이", year: 2019 }, t)).toMatchObject({ modelId: "ray", flId: "ray2" });
  });
  it("세대를 못 정하면 짝짓지 않는다", () => {
    expect(matchCar({ maker: "기아", model: "쏘렌토", year: null }, t)).toMatchObject({ modelId: null, why: "gen" });
    expect(matchCar({ maker: "현대", model: null }, t)).toMatchObject({ modelId: null, why: "empty" });
    expect(matchCar({ maker: "기아", model: "모하비", year: 2020 }, t)).toMatchObject({ modelId: null, why: "none" });
  });
  it("긴 차종 이름이 이긴다(아이오닉 6 ≠ 부분변경 아이오닉), 짧은 영문 이름은 낱말 경계", () => {
    expect(matchCar({ maker: "현대", model: "아이오닉6", year: 2023 }, t)).toMatchObject({ modelId: "ioniq6" });
    expect(matchCar({ maker: "현대", model: "G80", year: 2021 }, t)).toMatchObject({ modelId: "g80" });
    expect(matchCar({ maker: "현대", model: "G800", year: 2021 }, t)).toMatchObject({ modelId: null });
  });
  it("이름 나누기·동력 읽기", () => {
    expect(splitSrcName("기아 더 뉴 쏘렌토 (17년~20년)")).toEqual({ head: "기아 더 뉴 쏘렌토", from: 2017, to: 2020 });
    expect(splitSrcName("현대 쏘나타 (현재)")).toBeNull();
    expect(powerOf("쏘렌토 하이브리드")).toBe("hev");
    expect(powerOf("코나 일렉트릭")).toBe("ev");
    expect(powerOf("더 뉴 쏘렌토")).toBeNull();
    expect(powerOf("쏘렌토 PHEV")).toBe("phev");
    expect(powerOf("넥쏘")).toBe("fcev");
    expect(powerOfFuel("하이브리드")).toBe("hev");
    expect(powerOfFuel("가솔린")).toBeNull();
    expect(powerOfFuel(null)).toBeUndefined();
  });

  it("연료 칸이 먼저: 이름에 동력 말이 없어도 하이브리드 줄로, 맞는 줄이 없으면 부분변경 비움", () => {
    expect(matchCar({ srcName: "기아 쏘렌토 (20년~23년)", fuel: "하이브리드", year: 2021 }, t)).toMatchObject({ modelId: "mq4", flId: "mq1h" });
    expect(matchCar({ srcName: "기아 더 뉴 쏘렌토 (17년~20년)", fuel: "하이브리드", year: 2018 }, t)).toMatchObject({ modelId: "um", flId: null });
    expect(matchCar({ srcName: "기아 쏘렌토 하이브리드 (20년~23년)", fuel: "가솔린", year: 2021 }, t)).toMatchObject({ modelId: "mq4", flId: "mq1" });
  });
});
