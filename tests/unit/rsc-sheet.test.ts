// 관제시스템 '차량 정보' 상세(2026-12-04 실제 응답 모양) → 남은 작업, 입고 차량 현황표 합치기
import { describe, expect, it } from "vitest";
import {
  createRsc,
  rscCarOf,
  rscRemaining,
  rscRemainText,
} from "@/modules/partner/rsc";
import { appRemain, mergeRsc } from "@/modules/dashboard/shop-sheet";
import type { TvCar } from "@/modules/dashboard/tv";

const task = (
  id: number,
  name: string,
  order: number,
  status: string,
  who: string | null = null,
) => ({
  id,
  task_type: { id: order, name, order_priority: order },
  status,
  completed_at: status === "완료" ? "2026-12-04T09:00:00" : null,
  claimed_by_display_name: who,
});
const DETAIL = {
  id: 14351,
  car_number: "233어8100",
  brand: "기아",
  model: "K5",
  status: "공정 진행 중",
  is_urgent: false,
  created_at: "2026-12-04T08:39:00.492760",
  parts: [
    {
      part_type: { name: "차체" },
      location: { name: "샌딩룸#12-1" },
      status: "샌딩 진행 중",
      is_active: true,
      assigned_tasks: [
        task(1, "부착", 6, "대기"),
        task(2, "탈착", 1, "완료"),
        task(3, "샌딩", 4, "진행중", "코튼"),
        task(4, "조색/도장", 5, "대기"),
      ],
    },
    {
      part_type: { name: "도어캐치" },
      location: { name: "A구역" },
      status: "완료",
      is_active: true,
      assigned_tasks: [task(5, "탈착", 1, "완료"), task(6, "부착", 6, "완료")],
    },
    {
      part_type: { name: "뒷범퍼" },
      location: null,
      status: "대기",
      is_active: false,
      assigned_tasks: [task(7, "탈착", 1, "대기")],
    },
  ],
};

describe("관제 파츠 × 작업 → 남은 작업", () => {
  it("체크 안 된 작업만, 공정 차례대로, 꺼진 파츠·다 끝난 파츠 빼고", () => {
    const c = rscCarOf(DETAIL, "in_progress");
    expect(c.plate).toBe("233어8100");
    expect(c.model).toBe("기아 K5");
    const left = rscRemaining(c);
    expect(left.map((p) => p.name)).toEqual(["차체"]);
    expect(rscRemainText(left[0])).toBe(
      "차체(샌딩룸#12-1) ▶샌딩(코튼) · 조색/도장 · 부착",
    );
  });
});

const car = (
  plate: string,
  tags: string[],
  steps: TvCar["steps"] = [],
): TvCar =>
  ({
    id: plate,
    plate,
    model: "차",
    state: "work",
    sub: "",
    tags,
    done: 0,
    total: 0,
    current: null,
    due: null,
    dueWord: "미정",
    late: 0,
    inAt: "2026-12-04T00:00:00Z",
    orderNo: null,
    stage: "detach",
    doing: false,
    now: ["detach"],
    segs: [],
    steps,
  }) as TvCar;

describe("입고 차량 현황표 합치기", () => {
  it("번호판으로 잇고(띄어쓰기 무시), 관제에만 있는 차는 맨 아래", () => {
    const rsc = [
      rscCarOf(DETAIL, "in_progress"),
      rscCarOf(
        { id: 2, car_number: "08어8149", status: "상품화 완료", parts: [] },
        "awaiting_completion",
      ),
      rscCarOf({ ...DETAIL, id: 3, car_number: "33보6677" }, "in_progress"),
    ];
    const rows = mergeRsc(
      [
        car("233어 8100", ["테크베이"]),
        car("08어8149", ["테크베이"]),
        car(
          "12가3456",
          ["보험"],
          [
            { label: "판금", started: true, ended: false, assignee: "김" },
            { label: "도장", started: false, ended: false, assignee: null },
          ],
        ),
      ],
      rsc,
      { rscOnly: true },
    );
    expect(rows.map((r) => [r.plate, r.from])).toEqual([
      ["233어 8100", "rsc"],
      ["08어8149", "rsc"],
      ["12가3456", "app"],
      ["33보6677", "rsc"],
    ]);
    expect(rows[0].remain).toEqual([
      "차체(샌딩룸#12-1) ▶샌딩(코튼) · 조색/도장 · 부착",
    ]);
    expect(rows[1].note).toBe("관제: 상품화 완료");
    expect(rows[2].remain).toEqual(["▶판금(김) · 도장"]);
    expect(rows[3].state).toBe("관제에만 있음");
    expect(mergeRsc([], rsc, { rscOnly: false })).toEqual([]);
  });
  it("끝난 공정은 빼고, 다 끝났으면 빈 줄", () => {
    expect(
      appRemain({
        sub: "",
        steps: [{ label: "판금", started: true, ended: true, assignee: null }],
      }),
    ).toEqual([]);
  });
});

describe("관제 읽기(로그인 → 목록 → 상세, 읽기만)", () => {
  it("토큰이 없으면 로그인하고, 401이면 한 번 다시 로그인", async () => {
    const calls: string[] = [];
    let token: string | null = "old";
    const f = (async (url: string, init: RequestInit) => {
      const path = String(url).replace("https://rsc.test", "");
      calls.push(`${init.method} ${path.split("?")[0]}`);
      const auth = (init.headers as Record<string, string>).Authorization;
      const json = (d: unknown, status = 200) =>
        new Response(JSON.stringify(d), { status });
      if (path === "/api/auth/login") return json({ token: "new" });
      if (auth !== "Bearer new") return json({ detail: "expired" }, 401);
      if (path.startsWith("/api/vehicles/search"))
        return json(
          path.includes("in_progress")
            ? {
                items: [
                  { vehicle: { id: 14351, status_group: "in_progress" } },
                ],
                next_cursor: null,
              }
            : {
                items: [
                  {
                    vehicle: {
                      id: 9,
                      car_number: "08어8149",
                      status: "상품화 완료",
                      status_group: "awaiting_completion",
                    },
                  },
                ],
                next_cursor: null,
              },
        );
      if (path.startsWith("/api/vehicles/14351")) return json(DETAIL);
      return json({}, 404);
    }) as unknown as typeof fetch;
    const rsc = createRsc({
      fetch: f,
      url: "https://rsc.test",
      vendorId: 228,
      username: "u",
      password: "p",
      getToken: async () => token,
      putToken: async (t) => void (token = t),
    });
    const cars = await rsc.shopCars();
    expect(cars.map((c) => [c.plate, c.group])).toEqual([
      ["233어8100", "in_progress"],
      ["08어8149", "awaiting_completion"],
    ]);
    expect(token).toBe("new");
    expect(
      calls.every((c) => c.startsWith("GET") || c === "POST /api/auth/login"),
    ).toBe(true);
  });
});
