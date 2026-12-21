// 사무실 대기 서버(대표 2026-12-21): 서버가 알려 온 상태 읽기·한눈 상태·스크립트 안전장치
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanStandby, installCommand, standbyHealth, type Replication } from "@/modules/platform/server-standby";

const KEY = `ssh-ed25519 ${"A".repeat(68)} abs-server-to-standby`;
const now = Date.parse("2026-12-21T12:00:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
const rep = (state = "streaming", lagSec = 0): Replication => ({ connected: true, state, lagSec, behindBytes: 0, slot: { active: true, walStatus: "reserved", keptBytes: 0 } });

describe("서버가 알려 온 대기 서버 상태", () => {
  it("모양이 맞을 때만 읽고, 주소·열쇠는 정해진 꼴만 받는다", () => {
    expect(cleanStandby(undefined)).toBeNull();
    expect(cleanStandby({ ts: {} })).toBeNull();
    const a = cleanStandby({ ready: true, ts: { installed: true, state: "Running", loginUrl: "https://evil.example/x", ip: "100.101.2.3" }, pubKey: KEY, sync: { at: ago(1), ok: true, message: "보냄", ip: "1.2.3.4", filesAt: ago(2), standby: { db: "streaming", version: "zzz" } } });
    expect(a?.ts.loginUrl).toBe("");
    expect(a?.ts.ip).toBe("100.101.2.3");
    expect(a?.pubKey).toBe(KEY);
    expect(a?.sync?.ip).toBe("");
    expect(a?.sync?.standby?.db).toBe("streaming");
    expect(a?.sync?.standby?.version).toBe("");
    expect(cleanStandby({ ready: false, ts: { loginUrl: "https://login.tailscale.com/a/abc123" }, pubKey: "ssh-rsa AAAA" })?.ts.loginUrl).toBe("https://login.tailscale.com/a/abc123");
    expect(cleanStandby({ ready: false, ts: {}, pubKey: "ssh-rsa AAAA; rm -rf /" })?.pubKey).toBe("");
  });
  it("설치 명령은 열쇠를 작은따옴표 하나로 감싼다", () => {
    expect(installCommand(KEY)).toMatch(/standby\.sh\) 'ssh-ed25519 A+ abs-server-to-standby'$/);
  });
});

describe("한눈 상태", () => {
  const agent = (filesMin: number | null, ok = true) => ({ ...cleanStandby({ ready: true, ts: {}, pubKey: KEY, sync: { at: ago(1), ok, message: ok ? "보냄" : "사무실 대기 서버가 꺼져 있거나 인터넷이 끊겼습니다", filesAt: filesMin == null ? "" : ago(filesMin) } })!, at: ago(0) });
  it("준비 전·설치 중·정상·사진 늦음·끊김", () => {
    expect(standbyHealth({ agent: null }, null, now).health).toBe("off");
    expect(standbyHealth({ agent: agent(null, false) }, null, now).health).toBe("setup");
    expect(standbyHealth({ agent: agent(5) }, rep(), now).health).toBe("ok");
    expect(standbyHealth({ agent: agent(5) }, rep("streaming", 120), now).text).toMatch(/120초 늦음/);
    expect(standbyHealth({ agent: agent(null) }, rep(), now).text).toMatch(/사진·첨부 파일 첫 복사 중/);
    expect(standbyHealth({ agent: agent(90) }, rep(), now).health).toBe("warn");
    expect(standbyHealth({ agent: agent(5, false), everOk: true }, null, now).health).toBe("down");
  });
  it("첫 복사 진행률·바로 보내기 상태를 모양대로만 읽고, 10분 넘게 밀리면 노랑", () => {
    const x = cleanStandby({ ready: true, ts: {}, pubKey: KEY, sync: null, progress: { pct: 39, total: 5_400_000_000 }, watch: { at: ago(0), sentAt: ago(1), sent: 3, pending: -2, err: "x".repeat(300) } })!;
    expect(x.progress).toEqual({ pct: 39, total: 5_400_000_000 });
    expect(x.watch?.pending).toBe(0);
    expect(x.watch?.err.length).toBe(120);
    expect(cleanStandby({ ready: true, ts: {}, progress: { pct: 900 } })?.progress?.pct).toBe(100);
    expect(cleanStandby({ ready: true, ts: {} })?.watch).toBeNull();
    const first = { ...cleanStandby({ ready: true, ts: {}, pubKey: KEY, sync: { at: ago(1), ok: true, filesAt: "" }, progress: { pct: 39, total: 1 } })!, at: ago(0) };
    expect(standbyHealth({ agent: first }, rep(), now).text).toMatch(/첫 복사 중 39%/);
    expect(standbyHealth({ agent: agent(9) }, rep(), now).health).toBe("ok");
    expect(standbyHealth({ agent: agent(11) }, rep(), now).text).toMatch(/10분 넘게 밀림/);
  });
});

describe("스크립트 안전장치", () => {
  const home = readFileSync("deploy/minipc/standby-primary.sh", "utf8");
  const vm = readFileSync("deploy/standby/standby.sh", "utf8");
  const compose = readFileSync("deploy/compose.minipc.yml", "utf8");
  it("집 데이터베이스 문은 이 PC 안에만 열고, 바깥에는 Tailscale 안에서만 넘긴다(인터넷 공개 funnel 금지)", () => {
    expect(compose).toMatch(/- "127\.0\.0\.1:5432:5432"/);
    expect(compose).not.toMatch(/- "5432:5432"/);
    expect(home).toMatch(/tailscale serve --bg --tcp=5432 tcp:\/\/127\.0\.0\.1:5432/);
    expect(home).not.toMatch(/funnel/);
  });
  it("사진은 보내기만 하고 대기 서버에서 지우지 않는다", () => {
    expect(home).toMatch(/rsync -a /);
    expect(home).not.toMatch(/--delete/);
  });
  it("대기 서버는 집 열쇠를 Tailscale 주소에서만, 포트 넘기기 없이 받는다", () => {
    expect(vm).toMatch(/from=\\"100\.64\.0\.0\/10\\",no-agent-forwarding,no-X11-forwarding,no-port-forwarding,no-pty/);
  });
  it("대기 서버는 데이터베이스만 띄우고 앱·관문·밤 작업은 띄우지 않는다", () => {
    const sb = readFileSync("deploy/compose.standby.yml", "utf8");
    expect(sb).toMatch(/^ {2}db:$/m);
    expect(sb).not.toMatch(/^ {2}(app|caddy|jobs|tunnel|clamav):$/m);
  });
  it("사무실 PC 가 와이파이뿐이어도 되게 가상 PC 는 이 PC 안쪽 NAT 고정 주소를 쓴다(공유기에 바로 붙이지 않음)", () => {
    const ps = readFileSync("deploy/standby/new-vm.ps1", "utf8");
    expect(ps).toMatch(/-SwitchType Internal/);
    expect(ps).toMatch(/New-NetNat/);
    expect(ps).not.toMatch(/SwitchType External|802\.3/);
    expect(readFileSync("deploy/minipc/README.md", "utf8")).toMatch(/ssh abs@192\.168\.77\.10/);
  });
  it("스크립트가 set-env.sh 로 적는 이름은 모두 허용 목록에 있다(없으면 값이 소리 없이 버려짐)", () => {
    const allowed = (readFileSync("deploy/set-env.sh", "utf8").match(/^ALLOWED="([^"]*)"/m)?.[1] ?? "").split(/\s+/);
    const dir = "deploy/minipc";
    const names = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sh")))
      for (const line of readFileSync(`${dir}/${f}`, "utf8").split("\n"))
        if (/printf '[A-Z_]+=/.test(line) && /set-env\.sh/.test(line))
          for (const m of line.matchAll(/(?:printf '|\\n)([A-Z][A-Z0-9_]+)=/g)) names.add(m[1]);
    expect(names.has("STANDBY_REPL_PASSWORD")).toBe(true);
    for (const n of names) expect(allowed, n).toContain(n);
  });
  it("바로 보내기는 새로 생기거나 바뀐 파일만 보내고 지우지 않으며, 5분 차례와 같은 잠금을 쓴다", () => {
    const w = home.slice(home.indexOf("\nwatch)"), home.indexOf("\nstatus)"));
    expect(w).toMatch(/inotifywait -m -r -q -e close_write,moved_to/);
    expect(w).toMatch(/--files-from=/);
    expect(w).not.toMatch(/--delete/);
    expect(w).toMatch(/abs-standby-sync\.lock/);
    expect(readFileSync("deploy/minipc/agent.sh", "utf8")).toMatch(/standby-files-at" \] && ! pgrep -f 'standby-primary\\\.sh watch'/);
  });
  it("agent.sh 가 뒤로 띄우는 일은 agent 잠금(fd 9)을 물려받지 않는다(긴 첫 복사 동안 agent 가 멈추던 문제)", () => {
    const a = readFileSync("deploy/minipc/agent.sh", "utf8");
    const bg = a.split("\n").filter((l) => /setsid nohup .*&\s*$/.test(l));
    expect(bg.length).toBeGreaterThanOrEqual(3);
    for (const l of bg) expect(l).toMatch(/9>&- &\s*$/);
    expect(home).toMatch(/main\(\) \{\nexec 9>&-/);
  });
  it("사진을 다 보낸 뒤 대기 서버 상태를 다시 읽어 '대기 서버에 n'이 보내기 전 값으로 남지 않는다", () => {
    const s = home.slice(home.indexOf("\nsync)"), home.indexOf("\nwatch)"));
    const after = s.slice(s.indexOf('date -u +%FT%TZ > "$STATE/standby-files-at"'));
    expect(after.slice(0, 400)).toMatch(/standby\.sh state/);
  });
  it("두 스크립트 모두 도는 중 바뀌어도 엉키지 않게 main 으로 감싼다", () => {
    for (const t of [home, vm]) expect(t).toMatch(/\nmain "\$@"; exit \$\?\n$/);
  });
});
