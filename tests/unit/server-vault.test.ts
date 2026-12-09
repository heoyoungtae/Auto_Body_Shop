// 도난 대비(대표 2026-12-10): 예약 시각 계산·서버 상태 읽기·스크립트 안전장치
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanVault, nextRunAt } from "@/modules/platform/server-vault";

describe("도난 대비 예약 시각", () => {
  it("서울 기준 아직 안 지난 시각이면 오늘, 지났으면 내일", () => {
    const now = new Date("2026-12-10T12:00:00+09:00");
    expect(nextRunAt("22:00", now).toISOString()).toBe(new Date("2026-12-10T22:00:00+09:00").toISOString());
    expect(nextRunAt("09:30", now).toISOString()).toBe(new Date("2026-12-11T09:30:00+09:00").toISOString());
    // 자정 넘어(서울 00:30 = UTC 전날 15:30)도 서울 날짜로 계산
    expect(nextRunAt("01:00", new Date("2026-12-10T00:30:00+09:00")).toISOString()).toBe(new Date("2026-12-10T01:00:00+09:00").toISOString());
  });
  it("틀린 시각은 막는다", () => {
    expect(() => nextRunAt("25:00", new Date())).toThrow();
    expect(() => nextRunAt("", new Date())).toThrow();
  });
});

describe("서버가 알려 온 도난 대비 상태", () => {
  it("모양이 맞을 때만 읽는다", () => {
    expect(cleanVault(undefined)).toBeNull();
    expect(cleanVault({ tpm: true })).toBeNull();
    expect(cleanVault({ on: false, mounted: false, tpm: true, plainLeft: false, disk: "plain" })).toEqual({ on: false, mounted: false, tpm: true, plainLeft: false, disk: "plain" });
    expect(cleanVault({ on: true, disk: "<script>" })?.disk).toBe("");
  });
});

describe("vault.sh 안전장치", () => {
  const sh = readFileSync("deploy/minipc/vault.sh", "utf8");
  it("옮기기 전에 백업하고, 보안 칩으로 열리는지 켜기 전에 시험하고, 실패하면 되돌린다", () => {
    const i = (t: string) => sh.indexOf(t);
    expect(i("올리기 전 백업")).toBeGreaterThan(0);
    expect(i("올리기 전 백업")).toBeLessThan(i("암호화 저장 공간 만들기"));
    expect(i("보안 칩으로 저절로 열리는지 시험")).toBeLessThan(i("앱을 멈추고 데이터 옮기기"));
    expect(sh).toMatch(/undo "옮긴 데이터로 앱이 열리지 않음"/);
  });
  it("복구 열쇠와 임시 열쇠를 암호화 안 된 곳에 남기지 않는다", () => {
    expect(sh).toMatch(/KEYF=\$\(mktemp \/run\//); // 임시 열쇠는 메모리(/run)
    expect(sh).toMatch(/luksKillSlot -q "\$IMG" 0/);
    expect(sh).toMatch(/"\$KEYS\/recovery\.txt"/);
    expect(sh).not.toMatch(/recovery[^\n]*\$HOME/);
  });
  it("set-env.sh 는 .env 링크를 파일로 덮어쓰지 않는다", () => {
    expect(readFileSync("deploy/set-env.sh", "utf8")).toMatch(/readlink -f \.env/);
  });
});

describe("미니 PC 다시 켜기", () => {
  it("요청은 15분 기다리고, 받아 간 뒤 20분까지 '다시 켜는 중'", async () => {
    const { rebootState } = await import("@/modules/platform/server-reboot");
    const t0 = Date.parse("2026-12-10T02:00:00+09:00");
    const req = { at: new Date(t0).toISOString(), by: "u", taken: null };
    expect(rebootState({ req }, t0 + 60_000).waiting).toBe(true);
    expect(rebootState({ req }, t0 + 16 * 60_000).waiting).toBe(false);
    const taken = { ...req, taken: new Date(t0 + 5_000).toISOString() };
    expect(rebootState({ req: taken }, t0 + 5 * 60_000).running).toBe(true);
    expect(rebootState({ req: taken }, t0 + 30 * 60_000).late).toBe(true);
    const done = rebootState({ req: taken, result: { at: new Date(t0 + 3 * 60_000).toISOString(), ok: true, message: "" } }, t0 + 5 * 60_000);
    expect(done.running || done.late).toBe(false);
  });
  it("agent.sh 는 컨테이너를 손으로 멈추지 않고 다시 켠다", () => {
    const sh = readFileSync("deploy/minipc/agent.sh", "utf8");
    const part = sh.slice(sh.indexOf(".rebootGo // false' <<<\"${res:-null}\" 2>/dev/null)\" = true ]; then"));
    const block = part.slice(0, part.indexOf("\nfi\n"));
    expect(block).toContain("systemctl reboot");
    expect(block).not.toMatch(/docker compose (stop|down)/);
  });
});
