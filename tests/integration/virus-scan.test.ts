// 바이러스 검사(대표 2026-12-02 백신 A안): clamd 대화·올릴 때 막기·밤 검사·전체 다시 검사·격리
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, utimesSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { parseReply, scanBytes, scanUpload } from "@/modules/platform/virus-scan";
import { listStored, loadSweep, virusSweep } from "@/modules/platform/virus-sweep";
import { readStored, storeFile } from "@/modules/platform/storage";
import { seedShop, testDb } from "./db";
import { TINY_JPG } from "../fixtures/tiny-images";

const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR";

/** 흉내 clamd: INSTREAM 으로 받은 내용에 EICAR 가 있으면 FOUND */
function fakeClamd(): Promise<{ server: Server; port: number; streams: number }> {
  return new Promise((ok) => {
    const st = { server: null as unknown as Server, port: 0, streams: 0 };
    st.server = createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.toString("latin1").startsWith("zVERSION\0")) return void sock.end("ClamAV 1.4.1/27470/Mon Dec  1 08:21:02 2026\0");
        // zINSTREAM\0 [len][data]... [0000]
        let p = 10;
        const parts: Buffer[] = [];
        while (p + 4 <= buf.length) {
          const n = buf.readUInt32BE(p);
          if (n === 0) {
            st.streams++;
            const all = Buffer.concat(parts).toString("latin1");
            return void sock.end(all.includes("EICAR") ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
          }
          if (p + 4 + n > buf.length) return;
          parts.push(buf.subarray(p + 4, p + 4 + n));
          p += 4 + n;
        }
      });
    });
    st.server.listen(0, "127.0.0.1", () => {
      st.port = (st.server.address() as { port: number }).port;
      ok(st);
    });
  });
}

describe("clamd 답 읽기", () => {
  it("OK·FOUND·그 밖", () => {
    expect(parseReply("stream: OK")).toEqual({ status: "clean" });
    expect(parseReply("stream: Win.Test.EICAR_HDB-1 FOUND")).toEqual({ status: "infected", name: "Win.Test.EICAR_HDB-1" });
    expect(parseReply("INSTREAM size limit exceeded. ERROR").status).toBe("unavailable");
  });
  it("백신 주소가 없으면 검사 안 함, 닿지 않으면 unavailable", async () => {
    expect(await scanBytes(new Uint8Array([1]), "")).toEqual({ status: "off" });
    expect((await scanBytes(new Uint8Array([1]), "127.0.0.1:1", 2000)).status).toBe("unavailable");
  });
});

describe("올릴 때·밤 검사", () => {
  let db: Db;
  let clam: Awaited<ReturnType<typeof fakeClamd>>;
  let root: string;
  const PORT_ENV = process.env.CLAMAV_HOST;
  beforeEach(async () => {
    db = await testDb();
    await seedShop(db);
    clam = await fakeClamd();
    root = mkdtempSync(join(tmpdir(), "abs-virus-"));
    process.env.STORAGE_DIR = root;
  });
  afterEach(() => {
    clam.server.close();
    if (PORT_ENV === undefined) delete process.env.CLAMAV_HOST;
    else process.env.CLAMAV_HOST = PORT_ENV;
  });
  const host = () => `127.0.0.1:${clam.port}`;
  const scanVia = (bytes: Uint8Array) => scanBytes(bytes, host());

  it("흉내 clamd 와 실제로 주고받는다(큰 파일은 나눠 보냄)", async () => {
    const big = new Uint8Array(200_000).fill(65);
    big.set(Buffer.from(EICAR), 150_000);
    expect(await scanVia(big)).toEqual({ status: "infected", name: "Eicar-Test-Signature" });
    expect(await scanVia(new Uint8Array(1000))).toEqual({ status: "clean" });
  });

  it("올릴 때: 걸리면 보관하지 않고 대표 알림, 깨끗하면 보관", async () => {
    process.env.CLAMAV_HOST = host();
    const rel = await storeFile("ro/RO-1", TINY_JPG, "jpg");
    expect((await readStored(rel)).length).toBeGreaterThan(0);
    await expect(storeFile("docs/x", Buffer.from(`%PDF-1.4 ${EICAR}`), "pdf")).rejects.toThrow(/바이러스\(Eicar-Test-Signature\)/);
    expect(existsSync(join(root, "docs"))).toBe(false);
    expect(clam.streams).toBe(2);
  });

  it("백신이 꺼져 있으면(주소 없음) 그대로 보관한다", async () => {
    delete process.env.CLAMAV_HOST;
    const rel = await storeFile("ro/RO-1", TINY_JPG, "jpg");
    expect((await readStored(rel)).length).toBeGreaterThan(0);
    await expect(scanUpload(Buffer.from(EICAR), "x")).resolves.toBeUndefined();
  });

  it("밤 검사: 새 파일만 보고, 걸리면 격리·알림, 다음 밤엔 다시 안 봄", async () => {
    mkdirSync(join(root, "ro/RO-1"), { recursive: true });
    writeFileSync(join(root, "ro/RO-1/a.jpg"), "clean");
    writeFileSync(join(root, "ro/RO-1/b.pdf"), `%PDF ${EICAR}`);
    writeFileSync(join(root, "hr-x.bin"), EICAR); // 암호화 서류는 밤 검사에서 뺀다
    const deps = { host: "fake", root, scan: (b: Uint8Array) => scanVia(b), version: async () => "ClamAV 1.4.1/27470/x" };
    const now = new Date("2026-12-02T18:00:00Z"); // 수요일 03:00(서울)
    const msg = await virusSweep(db, now, deps);
    expect(msg).toMatch(/발견 1개/);
    expect(existsSync(join(root, "ro/RO-1/b.pdf"))).toBe(false);
    expect(existsSync(join(root, "quarantine/ro/RO-1/b.pdf"))).toBe(true);
    await expect(readStored("quarantine/ro/RO-1/b.pdf")).rejects.toThrow(/격리/);
    const st = await loadSweep(db);
    expect(st.found?.[0]).toMatchObject({ path: "ro/RO-1/b.pdf", name: "Eicar-Test-Signature" });
    expect(st.lastFullAt).toBeTruthy(); // 처음 한 번은 전체 검사로 시작
    // 다음 밤: 새 파일 없으면 검사 0개
    for (const f of await listStored(root)) utimesSync(join(root, f.rel), new Date("2026-12-01"), new Date("2026-12-01"));
    const msg2 = await virusSweep(db, new Date("2026-12-03T18:00:00Z"), deps);
    expect(msg2).toMatch(/검사 0개/);
  });

  it("일요일 전체 검사는 시간이 모자라면 다음 밤에 이어서 한다", async () => {
    mkdirSync(join(root, "a"), { recursive: true });
    for (const n of ["1", "2", "3", "4"]) writeFileSync(join(root, `a/${n}.jpg`), n);
    for (const f of await listStored(root)) utimesSync(join(root, f.rel), new Date("2026-11-01"), new Date("2026-11-01"));
    let t = 0;
    const deps = { host: "fake", root, scan: async () => ({ status: "clean" as const }), version: async () => "v", clock: () => (t += 100_000) };
    // 지난 전체 검사 8일 전 → 일요일에 새로 시작
    await virusSweep(db, new Date("2026-11-19T18:00:00Z"), { ...deps, clock: () => 0 }); // 지난 전체 검사 9일 전
    t = 0;
    const sun = new Date("2026-11-29T18:00:00Z"); // 서울 11-30 03:00 은 월요일 → 일요일 밤은 11-28T18Z
    const sundayNight = new Date("2026-11-28T18:00:00Z");
    expect(new Date(sundayNight.getTime() + 9 * 3600_000).getUTCDay()).toBe(0);
    const before = (await loadSweep(db)).lastFullAt;
    const m1 = await virusSweep(db, sundayNight, deps);
    expect(m1).toMatch(/다음 밤에 이어서/);
    expect((await loadSweep(db)).full?.after).toBe("a/2.jpg");
    t = 0;
    const m2 = await virusSweep(db, sun, deps);
    expect(m2).toMatch(/전체 검사 끝/);
    expect((await loadSweep(db)).lastFullAt).not.toBe(before);
  });

  it("백신이 멈춰 있으면 대표에게 하루 한 번 알린다", async () => {
    const deps = { host: "fake", root, scan: scanVia, version: async () => null };
    const now = new Date("2026-12-02T18:00:00Z");
    expect(await virusSweep(db, now, deps)).toMatch(/닿지 못함/);
    await virusSweep(db, now, deps);
    const n = await db.select().from(notification).where(eq(notification.dedupeKey, "virus-down-2026-12-03"));
    expect(n.length).toBe(1);
  });
});

