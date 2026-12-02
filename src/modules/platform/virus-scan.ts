// 바이러스 검사(대표 2026-12-02 '파일 올리기 보안 강화' 2묶음, 백신 A안).
// 미니 PC 에 ClamAV(clamd) 칸을 띄워 두고(compose.minipc.yml 'clamav', 메모리 상한 있음) 올리는 순간 검사한다.
// - 걸리면 보관하지 않고 대표에게 알린다.
// - 백신이 멈춰 있어도 업무는 막지 않는다. 그때 올라온 파일은 밤 03:00 검사(jobs virus_scan)가 다시 본다.
// - 일요일 밤에는 보관 파일 전체를 새 정의로 다시 검사한다(시간이 모자라면 다음 밤에 이어서).
// 걸린 파일은 보관 폴더 안 quarantine/ 으로 옮기며, 그 폴더는 화면에서 열 수 없다(storage.readStored).
// CLAMAV_HOST 는 '이름' 또는 '이름:포트'(기본 3310). 비어 있으면(오라클 테스트 서버·개발) 검사하지 않는다.
import { connect } from "node:net";
import { UserError } from "./errors";

export const clamHost = () => process.env.CLAMAV_HOST ?? "";
const PORT = 3310;
const CHUNK = 64 * 1024;

export type ScanResult =
  | { status: "clean" }
  | { status: "infected"; name: string }
  | { status: "unavailable"; why: string }
  | { status: "off" };

export class VirusFoundError extends UserError {}

/** clamd 에 한 번 묻고 답(끝의 \0 전까지)을 받는다 */
function ask(host: string, send: (w: (b: Uint8Array) => void) => void, timeoutMs: number): Promise<string> {
  return new Promise((ok, fail) => {
    const [h, p] = host.split(":");
    const s = connect({ host: h, port: Number(p) || PORT });
    const got: Buffer[] = [];
    const t = setTimeout(() => {
      s.destroy();
      fail(new Error("응답 없음"));
    }, timeoutMs);
    s.on("connect", () => {
      send((b) => s.write(b));
    });
    s.on("data", (d) => {
      got.push(d);
      if (d.includes(0)) s.end();
    });
    s.on("error", (e) => {
      clearTimeout(t);
      fail(e);
    });
    s.on("close", () => {
      clearTimeout(t);
      ok(Buffer.concat(got).toString("utf8").replace(/\0[\s\S]*$/, "").trim());
    });
  });
}

/** 한 파일 검사(clamd INSTREAM). 백신이 없거나 답이 없으면 unavailable */
export async function scanBytes(bytes: Uint8Array, host = clamHost(), timeoutMs = 30_000): Promise<ScanResult> {
  if (!host) return { status: "off" };
  let reply: string;
  try {
    reply = await ask(
      host,
      (w) => {
        w(Buffer.from("zINSTREAM\0"));
        for (let o = 0; o < bytes.length; o += CHUNK) {
          const part = bytes.subarray(o, o + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          w(len);
          w(part);
        }
        w(Buffer.alloc(4));
      },
      timeoutMs,
    );
  } catch (e) {
    lastDown = new Date();
    return { status: "unavailable", why: e instanceof Error ? e.message : String(e) };
  }
  return parseReply(reply);
}

export function parseReply(reply: string): ScanResult {
  if (/:\s*OK$/.test(reply)) return { status: "clean" };
  const m = /:\s*(.+?)\s+FOUND$/.exec(reply);
  if (m) return { status: "infected", name: m[1] };
  return { status: "unavailable", why: reply || "빈 답" };
}

/** 백신 상태: 정의 판(예 'ClamAV 1.4.1/27470/Mon Dec  1 08:21:02 2026') */
export async function clamVersion(host = clamHost()): Promise<string | null> {
  if (!host) return null;
  try {
    return (await ask(host, (w) => w(Buffer.from("zVERSION\0")), 5_000)) || null;
  } catch {
    return null;
  }
}

/** 최근에 백신에 닿지 못한 때(앱 메모리). 설정 › 서버 화면이 보여 준다 */
export let lastDown: Date | null = null;

const infectedMessage = (name: string) =>
  `이 파일에서 바이러스(${name})가 발견되어 받지 않았습니다. 보낸 사람에게 알리고, 이 파일을 연 PC는 백신으로 검사해 주세요`;

/**
 * 올릴 때 검사. 걸리면 VirusFoundError(보관 안 함) + 대표 알림, 백신이 멈춰 있으면 그냥 통과(밤 검사가 다시 봄).
 * where: 알림에 적을 곳(예 'ro/RO-2611-0001')
 */
export async function scanUpload(bytes: Uint8Array, where: string): Promise<void> {
  const r = await scanBytes(bytes);
  if (r.status !== "infected") return;
  void reportInfected(r.name, where, "올릴 때 막음");
  throw new VirusFoundError(infectedMessage(r.name));
}

/** 대표 알림·감사 기록. DB 는 필요할 때만 불러온다(보관 모듈이 DB 없이도 쓰이게) */
export async function reportInfected(name: string, where: string, how: string) {
  try {
    const { getDb } = await import("@/db/runtime");
    const { notifyRole } = await import("./notify");
    const { writeAudit } = await import("./audit");
    const db = await getDb();
    await notifyRole(db, "owner", `바이러스 발견(${how}): ${name} — ${where}`, `virus-${where}-${name}`.slice(0, 200), "/settings/server");
    await writeAudit(db, { actorId: null, action: "file.virus", entityType: "file", entityId: where.slice(0, 120), after: { name, how } });
  } catch {
    /* 알림 실패는 업로드 거절에 영향 없음 */
  }
}
