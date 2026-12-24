// 메일 보내기(개발자 2026-12-24): 새 라이브러리 없이 SMTP 를 직접 말한다. 가짜 메일 서버로 주고받기를 확인한다
import net from "node:net";
import { describe, expect, it } from "vitest";
import { buildMessage, encodeWord, sendMail } from "@/modules/platform/smtp";

/** 명령마다 정해 둔 답을 하는 가짜 서버. 받은 명령과 본문을 모은다 */
async function fakeServer(authCode = 235) {
  const got: string[] = [];
  let data = "";
  const server = net.createServer((s) => {
    let inData = false;
    let buf = "";
    s.write("220 fake ESMTP\r\n");
    s.on("data", (d) => {
      buf += d.toString();
      if (inData) {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        inData = false;
        s.write("250 queued\r\n");
      }
      let i;
      while (!inData && (i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        got.push(line);
        if (line.startsWith("EHLO")) s.write("250-fake\r\n250-AUTH PLAIN\r\n250 SIZE 35882577\r\n");
        else if (line.startsWith("AUTH")) s.write(authCode === 235 ? "235 ok\r\n" : "535-5.7.8 Username and Password not accepted\r\n535 5.7.8 bad\r\n");
        else if (line.startsWith("MAIL") || line.startsWith("RCPT")) s.write("250 ok\r\n");
        else if (line === "DATA") {
          s.write("354 go\r\n");
          inData = true;
        } else if (line === "QUIT") s.end("221 bye\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  return { got, data: () => data, connect: () => net.connect(port, "127.0.0.1"), close: () => server.close() };
}

const mail = { from: "dev@gmail.com", fromName: "제이모터스 개발자 Q&A", to: ["dev@gmail.com"], subject: "[제이모터스/홍길동] 인쇄가 안 돼요 (QA-2612-0001)", text: "본문\n.점으로 시작하는 줄", files: [{ name: "QA-2612-0001-1.hwp", type: "application/x-hwp", bytes: new Uint8Array([1, 2, 3]) }] };
const login = { host: "x", port: 465, user: "dev@gmail.com", pass: "abcdefghijklmnop" };

describe("SMTP 보내기", () => {
  it("로그인하고 보내는 사람·받는 사람·본문을 차례로 보낸다", async () => {
    const f = await fakeServer();
    await sendMail(login, mail, { connect: f.connect });
    f.close();
    expect(f.got[0]).toBe("EHLO abs-app");
    expect(Buffer.from(f.got[1].replace("AUTH PLAIN ", ""), "base64").toString()).toBe("\0dev@gmail.com\0abcdefghijklmnop");
    expect(f.got.slice(2, 5)).toEqual(["MAIL FROM:<dev@gmail.com>", "RCPT TO:<dev@gmail.com>", "DATA"]);
    expect(f.data()).toContain("Subject: =?UTF-8?B?");
    expect(f.data()).toContain("filename*=UTF-8''QA-2612-0001-1.hwp");
  });

  it("앱 비밀번호가 틀리면 까닭을 알려 준다", async () => {
    const f = await fakeServer(535);
    await expect(sendMail(login, mail, { connect: f.connect })).rejects.toThrow(/앱 비밀번호가 맞지 않습니다/);
    f.close();
  });

  it("서버가 없으면 연결 실패", async () => {
    await expect(sendMail(login, mail, { connect: () => net.connect(1, "127.0.0.1"), timeoutMs: 3000 })).rejects.toThrow(/연결하지 못했습니다|끊었습니다/);
  });
});

describe("메일 원문", () => {
  it("한글 제목은 글자를 자르지 않고 나누고, 이상한 주소는 막는다", () => {
    const w = encodeWord("가".repeat(40));
    const back = w.split("\r\n ").map((p) => Buffer.from(p.slice(10, -2), "base64").toString()).join("");
    expect(back).toBe("가".repeat(40));
    expect(encodeWord("plain")).toBe("plain");
    expect(() => buildMessage({ ...mail, to: ["a@b.com>\r\nBcc: x@y.com"] })).toThrow(/주소/);
    const raw = buildMessage({ ...mail, subject: "줄\r\n바꿈 Bcc: x" });
    expect(raw.split("\r\n").filter((l) => l.startsWith("Bcc"))).toHaveLength(0);
  });
});
