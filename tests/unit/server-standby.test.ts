// 사무실 대기 서버(대표 2026-12-21): 서버가 알려 온 상태 읽기·한눈 상태·스크립트 안전장치
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanStandby, handoverBlock, installCommand, standbyHealth, type Replication } from "@/modules/platform/server-standby";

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
  it("대기 서버는 평소 데이터베이스만 띄우고, 앱·터널·안내 화면은 넘겨받을 때(profiles)만 켠다", () => {
    const sb = readFileSync("deploy/compose.standby.yml", "utf8");
    expect(sb).toMatch(/^ {2}db:$/m);
    expect(sb).not.toMatch(/^ {2}(caddy|clamav):$/m);
    const blocks = sb.split(/\n(?= {2}[a-z]+:\n)/);
    for (const name of ["app", "jobs", "tunnel", "notice"]) {
      const b = blocks.find((x) => x.startsWith(`  ${name}:`));
      expect(b, name).toBeTruthy();
      expect(b, name).toMatch(/profiles:/);
    }
    const notice = blocks.find((x) => x.startsWith("  notice:")) ?? "";
    expect(notice).toMatch(/aliases: \[app\]/);
    expect(notice).toMatch(/127\.0\.0\.1|host\.docker\.internal:8088/);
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

describe("넘기기·넘겨받기", () => {
  const home = readFileSync("deploy/minipc/standby-primary.sh", "utf8");
  const vm = readFileSync("deploy/standby/standby.sh", "utf8");
  const agent = readFileSync("deploy/minipc/agent.sh", "utf8");
  const ready = (app: string, extra: Record<string, unknown> = {}) => {
    const a = cleanStandby({ ready: true, ts: { installed: true, state: "Running", ip: "100.101.2.3" }, pubKey: KEY, sync: { at: ago(1), ok: true, message: "", standby: { db: "streaming", app, ...extra } } });
    return a ? { ...a, at: ago(1) } : null;
  };
  it("사무실 앱이 집과 같은 버전으로 준비되고 복제가 살아 있을 때만 넘길 수 있다", () => {
    expect(handoverBlock({ agent: ready("abc1234") }, rep(), "abc1234")).toBe("");
    expect(handoverBlock({ agent: ready("abc1234") }, rep(), "def5678")).toMatch(/준비되지 않았/);
    expect(handoverBlock({ agent: ready("abc1234", { building: true }) }, rep(), "def5678")).toMatch(/만드는 중/);
    expect(handoverBlock({ agent: ready("abc1234") }, rep("catchup"), "abc1234")).toMatch(/실시간으로 복제/);
    expect(handoverBlock({ agent: ready("abc1234"), owner: { who: "office", at: ago(1), how: "home" } }, rep(), "abc1234")).toMatch(/이미/);
    expect(handoverBlock({ agent: null }, rep(), "abc1234")).toMatch(/준비하지 않았/);
  });
  it("대기 서버가 알린 사무실 앱·주인·넘겨받기 결과를 읽는다", () => {
    const a = ready("abc1234", { owner: "office", building: false, takeover: { at: ago(1), ok: false, running: false, message: "터널이 붙지 않음" } });
    expect(a?.sync?.standby?.app).toBe("abc1234");
    expect(a?.sync?.standby?.owner).toBe("office");
    expect(a?.sync?.standby?.takeover?.message).toBe("터널이 붙지 않음");
    expect(ready("abc; rm -rf /")?.sync?.standby?.app).toBe("");
  });
  it("넘겨받기는 승격 전에 버전·열쇠를 확인하고, 승격 뒤에야 주인 표시를 적는다", () => {
    const t = vm.slice(vm.indexOf("\ntakeover)"), vm.indexOf("\ntick)"));
    const promote = t.indexOf("pg_promote");
    expect(promote).toBeGreaterThan(0);
    expect(t.indexOf("app-built")).toBeLessThan(promote);
    expect(t.indexOf("refuse")).toBeLessThan(promote);
    expect(t.indexOf('> "$BASE/owner"')).toBeGreaterThan(promote);
    expect(t.indexOf("rm -sf notice")).toBeLessThan(t.indexOf("up -d app jobs tunnel"));
    expect(t.indexOf("dns_owner_office")).toBeLessThan(t.indexOf("dns_to_tunnel"));
  });
  it("집이 멈추면 정해 둔 분(설정, 1~60) 뒤 안내 화면만 열고, 넘겨받기는 대표 확인 뒤에만", () => {
    const k = vm.slice(vm.indexOf("\ntick)"));
    expect(k).toMatch(/downMin/);
    expect(k).toMatch(/--profile notice up -d notice tunnel/);
    expect(k).not.toMatch(/pg_promote|standby\.sh takeover/);
  });
  it("집 서버는 주인이 아니면 앱을 켜지 않는다(agent 맨 앞·새 버전 올리기·DDNS)", () => {
    expect(agent.indexOf("if [ -f /etc/abs-not-owner ]; then fence")).toBeGreaterThan(0);
    expect(agent.indexOf("if [ -f /etc/abs-not-owner ]; then fence")).toBeLessThan(agent.indexOf("cdn-cgi/trace"));
    expect(agent).toMatch(/_abs-owner\.\$SITE_HOST/);
    const up = readFileSync("deploy/minipc/update.sh", "utf8");
    const guard = up.indexOf("/etc/abs-not-owner");
    expect(guard).toBeGreaterThan(up.indexOf('g reset -q --hard "$new"'));
    expect(guard).toBeLessThan(up.indexOf("up -d"));
    expect(readFileSync("deploy/minipc/ddns.sh", "utf8")).toMatch(/abs-not-owner.*exit 0/);
  });
  it("앱에서 넘길 때는 집 앱을 먼저 멈추고 마지막 기록 위치까지 따라온 뒤 넘기며, 사무실이 거절하면 집 앱을 다시 켠다", () => {
    const h = home.slice(home.indexOf("\nhandover)"));
    expect(h.indexOf("stop app jobs caddy tunnel")).toBeLessThan(h.indexOf("CHECKPOINT"));
    expect(h.indexOf("pg_current_wal_lsn")).toBeLessThan(h.indexOf("standby.sh takeover"));
    expect(h).toMatch(/3\)[^\n]*restart_home|restart_home[^\n]*\n?[^\n]*return 3/);
  });
});
