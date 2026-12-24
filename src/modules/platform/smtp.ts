// 메일 보내기(개발자 2026-12-24 "등록시 개발자 이메일로 보낼 수 있나?"). 추가 비용 없게 Gmail 계정 + 앱 비밀번호로 보낸다.
// 새 라이브러리 없이 SMTP(465, 처음부터 TLS)를 직접 말한다. 보내는 일은 이것 하나라 필요한 명령만 쓴다.
import { randomBytes } from "node:crypto";
import tls from "node:tls";
import type { Duplex } from "node:stream";

export type MailFile = { name: string; type: string; bytes: Uint8Array };
export type Mail = { from: string; fromName?: string; to: string[]; subject: string; text: string; files?: MailFile[] };
export type SmtpLogin = { host: string; port: number; user: string; pass: string };

/** Gmail 한 통 한도 25MB(첨부는 base64 로 약 4/3 커짐). 여유를 두고 원본 합계 이만큼까지 붙인다 */
export const MAIL_FILES_BYTES = 17 * 1024 * 1024;
export const GMAIL: Omit<SmtpLogin, "user" | "pass"> = { host: "smtp.gmail.com", port: 465 };

const ADDR = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[^\s@<>"(),;:\\[\]]+$/;
export const validMailAddr = (s: string) => s.length <= 120 && ADDR.test(s);

/** 머리글의 한글: =?UTF-8?B?…?= 로, 한 덩어리 45바이트 안쪽에서 글자를 자르지 않고 나눈다 */
export function encodeWord(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const parts: string[] = [];
  let cur = "";
  for (const ch of s) {
    if (Buffer.byteLength(cur + ch) > 45) {
      parts.push(cur);
      cur = "";
    }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.map((p) => `=?UTF-8?B?${Buffer.from(p).toString("base64")}?=`).join("\r\n ");
}

const b64Lines = (b: Uint8Array) => (Buffer.from(b).toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** 보낼 메일 원문(MIME). 본문은 글, 첨부는 파일마다 한 마디 */
export function buildMessage(m: Mail, now = new Date(), boundary = `=_abs_${randomBytes(12).toString("hex")}`): string {
  for (const a of [m.from, ...m.to]) if (!validMailAddr(a)) throw new Error(`메일 주소가 이상합니다: ${a}`);
  const domain = m.from.split("@")[1];
  const head = [
    `From: ${m.fromName ? `${encodeWord(oneLine(m.fromName))} ` : ""}<${m.from}>`,
    `To: ${m.to.map((t) => `<${t}>`).join(", ")}`,
    `Subject: ${encodeWord(oneLine(m.subject))}`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(12).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const body = [`--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64Lines(Buffer.from(m.text.replace(/\r?\n/g, "\r\n")))];
  for (const f of m.files ?? []) {
    const name = oneLine(f.name) || "file";
    const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    body.push(
      `--${boundary}`,
      `Content-Type: ${f.type || "application/octet-stream"}; name="${ascii}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "",
      b64Lines(f.bytes),
    );
  }
  body.push(`--${boundary}--`, "");
  return [...head, "", ...body].join("\r\n");
}

/** 한 줄씩 읽어 'NNN ' 로 끝나는 응답(여러 줄이면 NNN- 이어짐)을 돌려준다 */
function reader(sock: Duplex) {
  let buf = "";
  const waiting: ((v: { code: number; text: string }) => void)[] = [];
  const lines: string[] = [];
  const flush = () => {
    const end = lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
    if (end < 0 || !waiting.length) return;
    const got = lines.splice(0, end + 1);
    waiting.shift()!({ code: Number(got[end].slice(0, 3)), text: got.map((l) => l.slice(4)).join(" ") });
    flush();
  };
  sock.on("data", (d: Buffer) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      lines.push(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
    flush();
  });
  return () =>
    new Promise<{ code: number; text: string }>((res) => {
      waiting.push(res);
      flush();
    });
}

/** 보내기. 실패하면 까닭을 담은 Error. connect 는 시험에서 바꿔 끼운다 */
export async function sendMail(login: SmtpLogin, m: Mail, opts: { timeoutMs?: number; connect?: () => Duplex } = {}): Promise<void> {
  const raw = buildMessage(m);
  const sock = opts.connect ? opts.connect() : tls.connect({ host: login.host, port: login.port, servername: login.host });
  const next = reader(sock);
  let failed: Error | null = null;
  const fail = new Promise<never>((_, rej) => {
    const t = setTimeout(() => rej((failed = new Error("메일 서버가 응답하지 않습니다(시간 초과)"))), opts.timeoutMs ?? 30_000);
    sock.on("error", (e) => rej((failed = new Error(`메일 서버에 연결하지 못했습니다: ${e.message}`))));
    sock.on("close", () => {
      clearTimeout(t);
      rej((failed ??= new Error("메일 서버가 연결을 끊었습니다")));
    });
  });
  fail.catch(() => {});
  const step = async (cmd: string | null, want: number, what: string) => {
    if (cmd !== null) sock.write(cmd + "\r\n");
    const r = await Promise.race([next(), fail]);
    if (r.code !== want) {
      const hint = r.code === 535 ? " — 보내는 주소나 앱 비밀번호가 맞지 않습니다" : "";
      throw new Error(`${what} 실패(${r.code} ${r.text.slice(0, 160)})${hint}`);
    }
  };
  try {
    await step(null, 220, "연결");
    await step("EHLO abs-app", 250, "인사");
    await step(`AUTH PLAIN ${Buffer.from(`\0${login.user}\0${login.pass}`).toString("base64")}`, 235, "로그인");
    await step(`MAIL FROM:<${m.from}>`, 250, "보내는 사람");
    for (const t of m.to) await step(`RCPT TO:<${t}>`, 250, "받는 사람");
    await step("DATA", 354, "본문 시작");
    // 줄 맨 앞 점은 두 개로(SMTP 규칙). base64·머리글에는 거의 없지만 지킨다
    await step(raw.replace(/\r\n\./g, "\r\n..") + "\r\n.", 250, "본문 보내기");
    sock.write("QUIT\r\n");
  } finally {
    sock.end();
    sock.destroy();
  }
}
