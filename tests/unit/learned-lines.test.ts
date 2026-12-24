// 차종별 배운 줄(대표 2026-12-24 '바로 넣고 배운 줄 딱지')
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import {
  buildLines,
  LEARNED_NOTE,
  type LineDraft,
} from "@/modules/repair/estimate-rules";
import {
  cleanLearned,
  learnedRules,
  learnPlan,
  type LearnedLine,
} from "@/modules/repair/learned-lines";
import { techbaySeed } from "@/modules/repair/partner-rate-rules";

const t = defaultLaborTable();
const values = Object.fromEntries(
  Object.entries(techbaySeed()).flatMap(([k, v]) =>
    v.dom == null ? [] : [[k, v.dom]],
  ),
);
const tb = {
  customerId: "c",
  name: "테크베이",
  onDate: "2026-12-24",
  origin: "dom" as const,
  values,
  spotPct: 50,
};
const dmg = {
  id: "d1",
  part: "r_quarter",
  method: "paint",
  sizeCm: null,
  calibrate: false,
  paintScope: "full",
};
const want = (list: LearnedLine[], model = "쏘렌토") =>
  buildLines(
    [dmg],
    t,
    "solid",
    "general",
    null,
    tb,
    undefined,
    undefined,
    true,
    undefined,
    model,
  ).filter((l) => l.category !== "part");
const final = (ls: LineDraft[]) =>
  ls.map((l) => ({
    damageId: l.damageId,
    category: l.category as string,
    laborCode: l.laborCode,
    name: l.name,
    laborWon: l.laborWon,
  }));
const input = (
  lines: ReturnType<typeof final>,
  w: LineDraft[],
  ro = "RO-1",
) => ({
  model: "쏘렌토",
  docNo: "ES-1",
  roDocNo: ro,
  at: "2026-12-24",
  damages: [dmg],
  want: w,
  lines,
});

describe("차종별 배운 줄", () => {
  it("리어램프 탈부착을 가니시·리어램프 탈부착 5만으로 바꾸면 배우고, 다음 같은 차종엔 그 줄만 딱지 달고 넣는다", () => {
    const w = want([]);
    expect(w.map((l) => l.name)).toEqual([
      "조수석 뒤펜더(쿼터) 도장",
      "조수석 리어램프 탈부착",
    ]);
    const lines = [
      ...final(w.filter((l) => !l.name.includes("리어램프"))),
      {
        damageId: "d1",
        category: "detach",
        laborCode: null,
        name: "조수석 뒤펜더 가니시,리어램프 탈부착",
        laborWon: 50000,
      },
    ];
    const p = learnPlan([], input(lines, w));
    expect(
      p.added.map((l) => [
        l.model,
        l.part,
        l.when,
        l.item.name,
        l.item.won,
        l.replaces,
      ]),
    ).toEqual([
      [
        "쏘렌토",
        "r_quarter",
        "paint",
        "조수석 뒤펜더 가니시,리어램프 탈부착",
        50000,
        ["c:RI-taillamp"],
      ],
    ]);
    const rules = learnedRules(p.list);
    const next = buildLines(
      [dmg],
      t,
      "solid",
      "general",
      null,
      tb,
      rules,
      undefined,
      true,
      undefined,
      "쏘렌토",
    );
    expect(
      next.map(
        (l) =>
          `${l.name}:${l.laborWon}:${l.note === LEARNED_NOTE ? "배운 줄" : ""}`,
      ),
    ).toEqual([
      "조수석 뒤펜더(쿼터) 도장:100000:",
      "조수석 뒤펜더 가니시,리어램프 탈부착:50000:배운 줄",
    ]);
    // 다른 차종엔 넣지 않는다
    expect(
      buildLines(
        [dmg],
        t,
        "solid",
        "general",
        null,
        tb,
        rules,
        undefined,
        true,
        undefined,
        "투싼",
      ).some((l) => l.note === LEARNED_NOTE),
    ).toBe(false);
  });
  it("같은 금액 자동 줄 이름만 바꾼 것은 배우지 않는다", () => {
    const w = want([]);
    const lines = [
      ...final(w.filter((l) => !l.name.includes("리어램프"))),
      {
        damageId: "d1",
        category: "detach",
        laborCode: null,
        name: "조수석 리어램프,테일램프 탈부착",
        laborWon: 30000,
      },
    ];
    expect(learnPlan([], input(lines, w)).added).toEqual([]);
  });
  it("두 수리 건에서 지우면 끈다(같은 수리 건은 한 번만 셈)", () => {
    const w0 = want([]);
    const learned = learnPlan(
      [],
      input(
        [
          ...final(w0.filter((l) => !l.name.includes("리어램프"))),
          {
            damageId: "d1",
            category: "detach",
            laborCode: null,
            name: "가니시 탈부착",
            laborWon: 20000,
          },
        ],
        w0,
      ),
    ).list;
    const w = buildLines(
      [dmg],
      t,
      "solid",
      "general",
      null,
      tb,
      learnedRules(learned),
      undefined,
      true,
      undefined,
      "쏘렌토",
    ).filter((l) => l.category !== "part");
    const without = final(w.filter((l) => l.note !== LEARNED_NOTE));
    const a = learnPlan(learned, input(without, w, "RO-2"));
    expect(a.dropped).toHaveLength(1);
    const again = learnPlan(a.list, input(without, w, "RO-2"));
    expect(again.dropped).toHaveLength(0);
    const b = learnPlan(a.list, input(without, w, "RO-3"));
    expect(b.offed).toHaveLength(1);
    expect(b.list[0]).toMatchObject({
      on: false,
      off: "auto",
      drops: ["RO-2", "RO-3"],
    });
    expect(learnedRules(b.list)).toEqual([]);
    // 꺼진 줄은 다시 배우지 않는다
    expect(
      learnPlan(
        b.list,
        input(
          [
            ...without,
            {
              damageId: "d1",
              category: "detach",
              laborCode: null,
              name: "가니시 탈부착",
              laborWon: 20000,
            },
          ],
          w,
          "RO-4",
        ),
      ).added,
    ).toEqual([]);
  });
  it("저장 값 검사", () => {
    expect(
      cleanLearned({
        list: [
          {
            id: "a",
            model: "K5",
            part: "hood",
            when: "paint",
            item: { name: "x 탈부착", won: 1.4 },
            on: false,
          },
          { id: "b" },
        ],
      }),
    ).toEqual([
      {
        id: "a",
        model: "K5",
        part: "hood",
        when: "paint",
        item: { code: null, name: "x 탈부착", cat: "detach", won: 1 },
        replaces: [],
        on: false,
        from: "",
        at: "",
        drops: [],
      },
    ]);
  });
});
