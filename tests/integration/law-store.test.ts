// 법령 원문 자동 갱신(대표 2026-12-23): 근거 조문 받기·새 판 비교·신구조문대비표·알림·확인, 새 값 후보 늦게 적용
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lawArticle, lawVersion, notification } from "@/db/schema";
import { citeKey } from "@/modules/law/cite";
import { ackLaw, lawDetail, lawFindIndex, lawVersionTodos, openChangedCites, parseLawBody, parseOldNew, refJos, refLaws } from "@/modules/law/store";
import { candidateReminders, checkLaws, lawWatchStatus, saveLawKey } from "@/modules/money/law-watch";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

const LAW = "근로기준법";
/** 법제처 응답 흉내(활용가이드 칸 이름). ver 가 바뀌면 근로기준법 제53조 글과 판이 바뀐다 */
function fake(ver: () => number) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    const u = new URL(String(url));
    const q = u.searchParams;
    calls.push(`${q.get("target")}:${q.get("query") ?? q.get("MST")}`);
    if (u.pathname.endsWith("lawSearch.do")) {
      const name = q.get("query")!;
      const v = name === LAW ? ver() : 1;
      return new Response(JSON.stringify({ LawSearch: { law: [{ 법령명한글: name, 법령일련번호: `${name}-${v}`, 공포일자: v === 1 ? "20250101" : "20261230", 시행일자: v === 1 ? "20250101" : "20270101" }] } }), { status: 200 });
    }
    const mst = q.get("MST")!;
    const [name, v] = [mst.slice(0, mst.lastIndexOf("-")), Number(mst.slice(mst.lastIndexOf("-") + 1))];
    if (q.get("target") === "oldAndNew")
      return new Response(JSON.stringify({ OldAndNewService: { 신구법존재여부: "Y", 구조문목록: { 조문: ["제53조(연장 근로의 제한) ① 1주간에 12시간"] }, 신조문목록: { 조문: ["제53조(연장 근로의 제한) ① 1주간에 10시간"] } } }), { status: 200 });
    const jos = [...new Set([...refJos(name), "1", "71", "132"])];
    const 조문단위 = jos.map((jo) => {
      const [n, g] = jo.split("의");
      const text = name === LAW && jo === "53" && v === 2 ? "1주간에 10시간" : "1주간에 12시간";
      // 시행규칙 제134조: 본문 속 조항·별지(대표 2026-12-24)
      if (name === "자동차관리법 시행규칙" && jo === "134")
        return { 조문번호: n, 조문여부: "조문", 조문제목: "사후관리", 조문내용: "제134조(사후관리)", 항: [{ 항내용: "①정비업자가 법 제58조제5항제7호·법 제71조제2항에 따라" }, { 항내용: "②별지 제89호의3서식을 발급한다. 다만, <개정 2019.12.9>가. 무상수리나. 제132조 각 호의 정비" }] };
      return { 조문번호: n, 조문가지번호: g ?? "", 조문여부: "조문", 조문제목: `제목${jo}`, 조문내용: `제${n}조(제목${jo})`, 항: [{ 항번호: "①", 항내용: `① ${text}`, 호: [{ 호번호: "1.", 호내용: "1. 호 글" }] }] };
    });
    const 별표 = name === "자동차관리법 시행규칙" ? { 별표단위: [{ 별표번호: "0089", 별표가지번호: "03", 별표구분: "서식", 별표제목: "점검ㆍ정비견적서", 별표서식파일링크: "/LSW/flDownload.do?flSeq=1", 별표서식PDF파일링크: "/LSW/flDownload.do?flSeq=2" }] } : undefined;
    return new Response(JSON.stringify({ 법령: { 기본정보: { 제개정구분: v === 2 ? "일부개정" : "제정" }, 개정문: { 개정문내용: ["개정 이유"] }, 조문: { 조문단위 }, ...(별표 ? { 별표 } : {}) } }), { status: 200 });
  }) as typeof fetch;
  return { f, calls };
}

describe("응답 읽기", () => {
  it("조문단위·항·호, 가지번호, 장 제목 빼기", () => {
    const p = parseLawBody({ 법령: { 기본정보: { 제개정구분: "일부개정" }, 조문: { 조문단위: [
      { 조문번호: "2", 조문여부: "전문", 조문내용: "제1장 총칙" },
      { 조문번호: "17", 조문가지번호: "2", 조문여부: "조문", 조문제목: "비과세", 조문내용: "제17조의2(비과세)", 항: { 항내용: "① 항", 호: [{ 호내용: "1. 호", 목: [{ 목내용: "가. 목" }] }] } },
    ] } } });
    expect(p.kind).toBe("일부개정");
    expect(p.articles).toEqual([{ jo: "17의2", title: "비과세", body: "제17조의2(비과세)\n① 항\n1. 호\n가. 목" }]);
  });
  it("신구조문대비표: 있으면 줄 짝, 없으면 N", () => {
    expect(parseOldNew({ x: { 신구법존재여부: "N" } })).toEqual({ exists: false, rows: [] });
    expect(parseOldNew({ x: { 구조문목록: { 조문: [{ content: "옛" }] }, 신조문목록: { 조문: "새" } } })).toEqual({ exists: true, rows: [{ old: "옛", new: "새" }] });
  });
});

describe("본문 속 조항·별지(대표 2026-12-24)", () => {
  it("같은 법령 조·다른 법령 조를 이어 받고, 별표·서식 목록을 저장한다", async () => {
    await saveLawKey(db, owner(), "myshop");
    const { f } = fake(() => 1);
    for (let i = 0; i < 8; i++) await checkLaws(db, new Date(`2026-12-0${i + 1}T00:00:00Z`), { f, force: true });
    expect((await lawWatchStatus(db)).syncFail).toEqual([]);
    const rule = await lawDetail(db, "자동차관리법 시행규칙");
    expect(rule.arts.map((a) => a.jo)).toEqual(expect.arrayContaining(["134", "132"]));
    expect(rule.cur?.byl).toEqual([{ no: 89, branch: 3, kind: "서식", title: "점검ㆍ정비견적서", file: "/LSW/flDownload.do?flSeq=1", pdf: "/LSW/flDownload.do?flSeq=2", img: "" }]);
    const act = await lawDetail(db, "자동차관리법");
    expect(act.arts.map((a) => a.jo)).toEqual(expect.arrayContaining(["58", "71"]));
    // 다른 법령은 별표가 없어도 목록을 받았다고 적는다(빈 목록)
    expect(act.cur?.byl).toEqual([]);
    // 찾기 칸 목록: 조문 본문·앱 글·별표 제목까지
    const idx = await lawFindIndex(db);
    const r = idx.find((e) => e.law === "자동차관리법 시행규칙")!;
    expect(r.arts.find((a) => a.jo === "134")?.text).toContain("별지 제89호의3서식");
    expect(r.forms).toEqual([{ label: "별지 89의3", title: "점검ㆍ정비견적서" }]);
    expect(idx.find((e) => e.law === "근로기준법")!.arts.some((a) => /\n.+/.test(a.text))).toBe(true);
    // 앱 근거가 아닌 조는 바뀜 계산·알림에 들지 않는다
    expect(await openChangedCites(db)).toEqual([]);
  });
});

describe("법령 원문 자동 갱신", () => {
  it("처음은 기준만(나눠 받음), 새 판이면 바뀐 근거 조·신구조문대비표·대표 알림·확인", async () => {
    await saveLawKey(db, owner(), "myshop");
    let v = 1;
    const { f } = fake(() => v);
    // 처음: 하루 12개씩 나눠 받는다. 다 받을 때까지 '지금 확인'
    for (let i = 0; i < 6; i++) await checkLaws(db, new Date(`2026-12-0${i + 1}T00:00:00Z`), { f, force: true });
    const st = await lawWatchStatus(db);
    expect(st.syncFail).toEqual([]);
    const got = await db.select({ law: lawVersion.law, first: lawVersion.first }).from(lawVersion);
    expect(got.length).toBeGreaterThanOrEqual(refLaws().length);
    expect(got.every((g) => g.first)).toBe(true);
    expect(await lawVersionTodos(db, owner())).toEqual([]);
    const base = await lawDetail(db, LAW);
    expect(base.arts.find((a) => a.jo === "53")?.body).toContain("12시간");
    // 근로기준법 개정
    v = 2;
    await checkLaws(db, new Date("2027-01-02T00:00:00Z"), { f, force: true });
    const d = await lawDetail(db, LAW);
    expect(d.cur?.first).toBe(false);
    expect(d.cur?.changedJos).toEqual(["53"]);
    expect(d.cur?.kind).toBe("일부개정");
    expect(d.arts.find((a) => a.jo === "53")?.body).toContain("10시간");
    expect((d.cur?.oldNew as { exists: boolean }).exists).toBe(true);
    const notes = await db.select({ t: notification.title }).from(notification).where(eq(notification.userId, ids.owner));
    expect(notes.some((n) => n.t.includes("법령 개정: 근로기준법") && n.t.includes("신구조문대비표"))).toBe(true);
    expect(await openChangedCites(db)).toContain(citeKey(LAW, "53"));
    expect((await lawVersionTodos(db, owner())).map((t) => t.what)[0]).toContain("법령 개정 1건");
    await expect(ackLaw(db, { id: ids.account, roles: ["accounting"] }, LAW)).rejects.toThrow(/대표/);
    await ackLaw(db, owner(), LAW);
    expect(await openChangedCites(db)).toEqual([]);
    expect(await lawVersionTodos(db, owner())).toEqual([]);
    // 같은 판을 다시 보면 새로 받지 않는다
    const before = await db.select().from(lawArticle);
    await checkLaws(db, new Date("2027-01-03T00:00:00Z"), { f, force: true });
    expect((await db.select().from(lawArticle)).length).toBe(before.length);
    expect((await db.select().from(lawVersion).where(and(eq(lawVersion.law, LAW)))).length).toBe(2);
  });
  it("새 값 후보 시행일 7일 전·전날·당일 대표 알림", async () => {
    expect(await candidateReminders(db, new Date("2026-12-25T00:00:00Z"))).toContain("0건");
  });
});

describe("법제처 거절", () => {
  it("사용자 검증 실패 글을 그대로 알린다", async () => {
    await saveLawKey(db, owner(), "myshop");
    const f = (async () => new Response(JSON.stringify({ result: "사용자 정보 검증에 실패하였습니다.", msg: "OPEN API 호출 시 사용자 검증을 위하여 정확한 서버장비의 IP주소 및 도메인주소를 등록해 주세요." }), { status: 200 })) as unknown as typeof fetch;
    const r = await checkLaws(db, new Date("2026-12-23T00:00:00Z"), { f, force: true });
    expect(r.status).toBe("failed");
    expect(r.message).toContain("사용자 정보 검증에 실패");
  });
});
