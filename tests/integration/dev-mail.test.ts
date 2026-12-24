// 개발자 메일(개발자 2026-12-24 "등록시 개발자 이메일로 [업체명/사용자]제목,내용,첨부파일로", "대표가 바꿀 필요가 없는 건데?"):
// 주소는 개발자 열쇠로, 앱 비밀번호는 한 번만 쓰는 링크에서 개발자가 직접(시험 메일이 가야 저장), 질문마다 한 통
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, settingChange } from "@/db/schema";
import { eq } from "drizzle-orm";
import { clearDevMail, devMailLinkState, devMailLogin, devMailView, findDevKey, issueDevKey, makeDevMailLink, setDevMailAddr, useDevMailLink, type DevKey } from "@/modules/platform/dev-access";
import type { Mail } from "@/modules/platform/smtp";
import { addQuestionFile, askQuestion } from "@/modules/staff/qna";
import { mailQuestion } from "@/modules/staff/qna-mail";
import { TINY_PNG } from "../fixtures/tiny-images";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
let key: DevKey;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
  const { token } = await issueDevKey(db, { id: ids.owner, roles: ["owner"] }, { label: "Claude", days: 7, password: ids.password });
  key = (await findDevKey(db, token))!;
});
const PASS = "abcd efgh ijkl mnop";
const ok = async () => {};

async function setup() {
  await setDevMailAddr(db, key, { from: "Dev@Gmail.com" });
  const { token } = await makeDevMailLink(db, key);
  await useDevMailLink(db, token, PASS, ok);
}

describe("개발자 메일 설정", () => {
  it("주소는 열쇠로, 비밀번호는 링크에서: 시험 메일이 가야 저장하고 링크는 한 번만", async () => {
    await expect(makeDevMailLink(db, key)).rejects.toThrow(/보내는 주소를 먼저/);
    await expect(setDevMailAddr(db, key, { from: "dev" })).rejects.toThrow(/Gmail 주소/);
    expect(await setDevMailAddr(db, key, { from: "Dev@Gmail.com" })).toMatchObject({ from: "dev@gmail.com", to: "dev@gmail.com", hasPass: false });
    const { token } = await makeDevMailLink(db, key);
    expect((await devMailView(db))?.linkOpenUntil).toBeTruthy();
    expect((await devMailLinkState(db, "x" + token)).ok).toBe(false);
    await expect(useDevMailLink(db, token, "1234", ok)).rejects.toThrow(/16자리/);
    // 시험 메일이 안 가면 저장 안 하고 링크는 남는다
    await expect(useDevMailLink(db, token, PASS, async () => { throw new Error("로그인 실패(535)"); })).rejects.toThrow(/저장하지 않았습니다/);
    expect(await devMailLogin(db)).toBeNull();
    let sentTo = "";
    await useDevMailLink(db, token, PASS, async (login, _f, to) => { sentTo = `${login.user}>${to}`; });
    expect(sentTo).toBe("dev@gmail.com>dev@gmail.com");
    expect((await devMailLogin(db))?.login).toMatchObject({ host: "smtp.gmail.com", port: 465, user: "dev@gmail.com", pass: "abcdefghijklmnop" });
    await expect(useDevMailLink(db, token, PASS, ok)).rejects.toThrow(/이미 쓴 링크/);
    const [c] = await db.select().from(appConfig).where(eq(appConfig.key, "dev_access"));
    expect(JSON.stringify(c.data)).not.toContain("abcdefgh");
    const v = await devMailView(db);
    expect(v).toMatchObject({ hasPass: true, lastOk: true, linkOpenUntil: null });
    expect(JSON.stringify(v)).not.toContain("passEnc");
    // 받는 주소만 바꾸면 비밀번호 그대로, 보내는 계정을 바꾸면 비움
    await setDevMailAddr(db, key, { to: "me@example.com" });
    expect((await devMailLogin(db))?.to).toBe("me@example.com");
    await setDevMailAddr(db, key, { from: "other@gmail.com" });
    expect(await devMailLogin(db)).toBeNull();
    await clearDevMail(db, key);
    expect(await devMailView(db)).toBeNull();
  });

  it("링크는 30분 지나면 못 쓴다", async () => {
    await setDevMailAddr(db, key, { from: "dev@gmail.com" });
    const { token } = await makeDevMailLink(db, key, new Date(Date.now() - 31 * 60_000));
    await expect(useDevMailLink(db, token, PASS, ok)).rejects.toThrow(/기한/);
  });

  it("앱 비밀번호와 링크는 바꾼 이력에 남지 않는다", async () => {
    await setup();
    const rows = await db.select().from(settingChange).where(eq(settingChange.key, "dev_access"));
    expect(rows.length).toBeGreaterThan(0);
    const [c] = await db.select().from(appConfig).where(eq(appConfig.key, "dev_access"));
    expect(JSON.stringify(rows)).not.toContain((c.data as { mail: { passEnc: string } }).mail.passEnc);
  });
});

describe("질문 메일", () => {
  it("질문을 [업체명/물은 사람] 제목·내용·첨부로 보내고 결과를 남긴다", async () => {
    const asker = { id: ids.manager, roles: ["plant_manager" as const] };
    const q = await askQuestion(db, asker, { topic: "기타", title: "견적서 인쇄가 안 돼요", body: "인쇄 단추를 눌러도 반응이 없습니다", screen: "견적서" });
    await addQuestionFile(db, asker, q.id, TINY_PNG, "화면.png");
    const sent: Mail[] = [];
    expect(await mailQuestion(db, q.id, async (_l, m) => void sent.push(m))).toBe("off");
    await setup();
    expect(await mailQuestion(db, q.id, async (_l, m) => void sent.push(m))).toBe("sent");
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.subject).toMatch(/^\[.+\/.+\] 견적서 인쇄가 안 돼요 \(QA-\d{4}-\d{4}\)$/);
    expect(m.text).toContain("인쇄 단추를 눌러도");
    expect(m.text).toContain("화면: 견적서");
    expect(m.files).toHaveLength(1);
    expect(m.files![0].name).toMatch(/^QA-\d{4}-\d{4}-1\.(png|webp|jpg)$/);
    expect(await mailQuestion(db, q.id, async () => { throw new Error("로그인 실패(535)"); })).toBe("failed");
    expect(await devMailView(db)).toMatchObject({ lastOk: false, lastErr: "로그인 실패(535)" });
  });
});
