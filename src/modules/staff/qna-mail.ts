// 새 질문을 개발자 메일로(개발자 2026-12-24 "등록시 개발자 이메일로 보낼 수 있나? [업체명/사용자]제목,내용,첨부파일로").
// 설정 › 서버 › 개발자 창구에 메일을 넣어 두었을 때만 보낸다. 못 보내도 질문은 그대로(Claude 가 창구로 읽는다).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, staffQuestion } from "@/db/schema";
import { APP_SHORT_NAME } from "@/modules/platform/brand";
import { devMailLogin, noteDevMail } from "@/modules/platform/dev-access";
import { loadShopInfo } from "@/modules/platform/shop";
import { MAIL_FILES_BYTES, type Mail, type MailFile, sendMail } from "@/modules/platform/smtp";
import { readStored } from "@/modules/platform/storage";
import { QNA_KIND_LABEL, qnaKindOfPath } from "./qna-files";
import { QNA_AUTO_ASKER } from "./qna";

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  hwp: "application/x-hwp",
  hwpx: "application/hwp+zip",
  csv: "text/csv",
  txt: "text/plain",
};

type Q = typeof staffQuestion.$inferSelect;

/** 메일 한 통(제목·본문·첨부). 첨부는 합계 한도까지, 넘는 것은 본문에 이름·크기만 */
export function questionMail(q: Q, asker: string, shop: string, files: { path: string; bytes: Uint8Array }[], from: string, to: string): Mail {
  const attached: MailFile[] = [];
  const skipped: string[] = [];
  let total = 0;
  files.forEach((f, i) => {
    const ext = f.path.split(".").pop() ?? "";
    const name = `${q.docNo}-${i + 1}.${ext}`;
    if (total + f.bytes.length > MAIL_FILES_BYTES) {
      skipped.push(`${name}(${QNA_KIND_LABEL[qnaKindOfPath(f.path)]}, ${(f.bytes.length / 1048576).toFixed(1)}MB)`);
      return;
    }
    total += f.bytes.length;
    attached.push({ name, type: MIME[ext] ?? "application/octet-stream", bytes: f.bytes });
  });
  const lines = [
    `질문 번호: ${q.docNo}${q.urgent ? " (급함)" : ""}`,
    `업체: ${shop}`,
    `물은 사람: ${asker}`,
    `분야: ${q.topic}`,
    ...(q.screen ? [`화면: ${q.screen}`] : []),
    `제목: ${q.title}`,
    "",
    q.body,
    "",
    ...(files.length ? [`첨부 ${files.length}개${skipped.length ? `. 메일 크기 한도로 못 붙인 것: ${skipped.join(", ")}` : ""}`] : []),
    ...(q.errorRefs.length ? ["", "최근 오류:", ...q.errorRefs.map((e) => `- ${e.at} ${e.code} ${e.path} ${e.message}`.slice(0, 300))] : []),
  ];
  return { from, fromName: `${shop} 개발자 Q&A`, to: [to], subject: `[${shop}/${asker}] ${q.title} (${q.docNo})`, text: lines.join("\n"), files: attached };
}

/** 질문 하나를 보낸다. 메일 설정이 없으면 아무것도 안 함. 결과는 설정 › 서버에 마지막 결과로 남긴다 */
export async function mailQuestion(db: Db, id: string, send: typeof sendMail = sendMail): Promise<"off" | "sent" | "failed"> {
  const cfg = await devMailLogin(db);
  if (!cfg) return "off";
  try {
    const [r] = await db.select({ q: staffQuestion, asker: appUser.name }).from(staffQuestion).leftJoin(appUser, eq(appUser.id, staffQuestion.askerId)).where(eq(staffQuestion.id, id));
    if (!r) throw new Error("질문을 찾지 못했습니다");
    const shop = (await loadShopInfo(db)).name.trim() || APP_SHORT_NAME;
    const files = await Promise.all(r.q.photos.map(async (path) => ({ path, bytes: await readStored(path) })));
    await send(cfg.login, questionMail(r.q, r.asker ?? QNA_AUTO_ASKER, shop, files, cfg.from, cfg.to));
    await noteDevMail(db, true, null);
    return "sent";
  } catch (e) {
    await noteDevMail(db, false, e instanceof Error ? e.message : String(e)).catch(() => {});
    return "failed";
  }
}
