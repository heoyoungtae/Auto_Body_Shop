// 개발자 메일(개발자 2026-12-24 "등록시 개발자 이메일로 [업체명/사용자]제목,내용,첨부파일로"): 대표만 설정, 비밀번호는 암호화, 질문마다 한 통
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { eq } from "drizzle-orm";
import { devMailLogin, devMailView, saveDevMail, clearDevMail } from "@/modules/platform/dev-access";
import type { Mail } from "@/modules/platform/smtp";
import { addQuestionFile, askQuestion } from "@/modules/staff/qna";
import { mailQuestion } from "@/modules/staff/qna-mail";
import { TINY_PNG } from "../fixtures/tiny-images";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const PASS = "abcd efgh ijkl mnop";

describe("개발자 메일", () => {
  it("대표만 넣고, 앱 비밀번호는 암호화해 화면에 안 보인다", async () => {
    await expect(saveDevMail(db, { id: ids.manager, roles: ["plant_manager"] }, { from: "dev@gmail.com", to: "", pass: PASS })).rejects.toThrow(/대표만/);
    await expect(saveDevMail(db, owner(), { from: "dev", to: "", pass: PASS })).rejects.toThrow(/Gmail 주소/);
    await expect(saveDevMail(db, owner(), { from: "dev@gmail.com", to: "", pass: "1234" })).rejects.toThrow(/16자리/);
    await expect(saveDevMail(db, owner(), { from: "dev@gmail.com", to: "", pass: "" })).rejects.toThrow(/앱 비밀번호/);
    await saveDevMail(db, owner(), { from: "Dev@Gmail.com", to: "", pass: PASS });
    const [c] = await db.select().from(appConfig).where(eq(appConfig.key, "dev_access"));
    expect(JSON.stringify(c.data)).not.toContain("abcdefgh");
    const v = await devMailView(db);
    expect(v).toMatchObject({ from: "dev@gmail.com", to: "dev@gmail.com", hasPass: true });
    expect(JSON.stringify(v)).not.toContain("passEnc");
    expect((await devMailLogin(db))?.login).toMatchObject({ host: "smtp.gmail.com", port: 465, user: "dev@gmail.com", pass: "abcdefghijklmnop" });
    // 비밀번호를 비우면 예전 것 그대로
    await saveDevMail(db, owner(), { from: "dev@gmail.com", to: "me@example.com", pass: "" });
    expect((await devMailLogin(db))?.login.pass).toBe("abcdefghijklmnop");
    await clearDevMail(db, owner());
    expect(await devMailLogin(db)).toBeNull();
  });

  it("질문을 [업체명/물은 사람] 제목·내용·첨부로 보내고 결과를 남긴다", async () => {
    const asker = { id: ids.manager, roles: ["plant_manager" as const] };
    const q = await askQuestion(db, asker, { topic: "기타", title: "견적서 인쇄가 안 돼요", body: "인쇄 단추를 눌러도 반응이 없습니다", screen: "견적서" });
    await addQuestionFile(db, asker, q.id, TINY_PNG, "화면.png");
    const sent: Mail[] = [];
    expect(await mailQuestion(db, q.id, async (_l, m) => void sent.push(m))).toBe("off");
    await saveDevMail(db, owner(), { from: "dev@gmail.com", to: "", pass: PASS });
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

describe("바꾼 이력", () => {
  it("메일 앱 비밀번호는 이력에 남지 않는다", async () => {
    const { settingChange } = await import("@/db/schema");
    await saveDevMail(db, owner(), { from: "dev@gmail.com", to: "", pass: PASS });
    const rows = await db.select().from(settingChange).where(eq(settingChange.key, "dev_access"));
    expect(rows.length).toBeGreaterThan(0);
    const [c] = await db.select().from(appConfig).where(eq(appConfig.key, "dev_access"));
    const enc = (c.data as { mail: { passEnc: string } }).mail.passEnc;
    expect(JSON.stringify(rows)).not.toContain(enc);
  });
});
