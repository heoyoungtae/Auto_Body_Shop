// 사무실 대기 서버(대표 2026-12-21): 서버가 알려 온 상태 읽기·한눈 상태·스크립트 안전장치
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanStandby, installCommand, standbyHealth, standbyHost, type Replication } from "@/modules/platform/server-standby";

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
  it("대기 서버는 평소 데이터베이스·standby 주소 터널만 띄우고, 앱·검사·밤 작업·앱 주소 터널은 전환할 때(profiles)만 켠다", () => {
    const sb = readFileSync("deploy/compose.standby.yml", "utf8");
    expect(sb).toMatch(/^ {2}db:$/m);
    expect(sb).not.toMatch(/^ {2}(caddy|notice):$/m);
    const blocks = sb.split(/\n(?= {2}[a-z]+:\n)/);
    for (const name of ["app", "jobs", "tunnel", "clamav"]) {
      const b = blocks.find((x) => x.startsWith(`  ${name}:`));
      expect(b, name).toBeTruthy();
      expect(b, name).toMatch(/profiles: \["takeover"\]/);
    }
    const ot = blocks.find((x) => x.startsWith("  otunnel:")) ?? "";
    expect(ot).not.toMatch(/profiles:/);
    expect(ot).toMatch(/STANDBY_TUNNEL_TOKEN/);
    // 두 데이터베이스 모두 갈라진 몇 초만 맞출 수 있게
    expect(sb).toMatch(/wal_log_hints=on/);
    expect(readFileSync("deploy/compose.minipc.yml", "utf8")).toMatch(/wal_log_hints=on/);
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

describe("전환·본래 서버로 전환(대표 2026-12-22)", () => {
  const home = readFileSync("deploy/minipc/standby-primary.sh", "utf8");
  const vm = readFileSync("deploy/standby/standby.sh", "utf8");
  const agent = readFileSync("deploy/minipc/agent.sh", "utf8");
  const con = readFileSync("deploy/standby/console.py", "utf8");
  const part = (src: string, name: string) => src.slice(src.indexOf(`\n${name})`), src.indexOf("\n  ;;", src.indexOf(`\n${name})`)));
  const ready = (extra: Record<string, unknown> = {}) => {
    const a = cleanStandby({ ready: true, ts: { installed: true, state: "Running", ip: "100.101.2.3" }, pubKey: KEY, sync: { at: ago(1), ok: true, message: "", standby: { db: "streaming", app: "abc1234", ...extra } } });
    return a ? { ...a, at: ago(1) } : null;
  };
  it("standby 주소는 앱 주소의 첫 마디를 바꾼 것", () => {
    expect(standbyHost("app.jmotors.co.kr")).toBe("standby.jmotors.co.kr");
    expect(standbyHost("localhost")).toBe("");
  });
  it("대기 서버가 알린 앱 준비·전환·끊김 상태를 모양대로만 읽는다", () => {
    const a = ready({ owner: "office", appReady: false, appPrev: true, otunnel: "on", blips7: 3, switch: { dir: "home", at: ago(1), running: true, ok: false, message: "마지막 기록을 받는 중" }, live: { state: "down", since: ago(2) } });
    const v = a?.sync?.standby;
    expect(v?.owner).toBe("office");
    expect(v?.appPrev).toBe(true);
    expect(v?.otunnel).toBe("on");
    expect(v?.blips7).toBe(3);
    expect(v?.switch?.dir).toBe("home");
    expect(v?.live?.state).toBe("down");
    expect(ready({ app: "abc; rm -rf /", live: { state: "evil" }, otunnel: "x" })?.sync?.standby).toMatchObject({ app: "", live: { state: "unknown" }, otunnel: "none" });
  });
  it("끊김은 복제 상태가 아니라 앱(저장까지)·집 데이터베이스 문 두 길로, 사무실 인터넷이 될 때만 판단한다", () => {
    expect(con).toMatch(/\/api\/health\?w=1/);
    expect(con).toMatch(/tcp_ok\(pe\("STANDBY_PRIMARY_HOST"\)/);
    expect(con).toMatch(/tcp_ok\("1\.1\.1\.1", 443\)/);
    expect(con).not.toMatch(/pg_stat_wal_receiver/);
    expect(con).toMatch(/"probeSec": 5, "downSec": 10, "managerSwitch": False/);
    // 문자는 보내지 않는다(휴대폰 앱 알림만)
    expect(vm + con).not.toMatch(/standby-alert|sendOwnerAlert|문자를 보/);
  });
  it("standby 화면은 로그인 전 아무것도 보이지 않고, 사무실 PC 감시용 상태는 밖(터널)에서 안 보인다", () => {
    const login = con.slice(con.indexOf("def login_page"), con.indexOf("def main_page"));
    expect(login).not.toMatch(/panel\(|vm_state|LIVE/);
    expect(con).toMatch(/if self\.remote\(\) or self\.client_address\[0\] not in \("127\.0\.0\.1", "192\.168\.77\.1"\)/);
    expect(con).toMatch(/HttpOnly; SameSite=Strict/);
    expect(con).toMatch(/hmac\.compare_digest\(f\.get\("csrf"/);
  });
  it("대기 서버로 전환: 살아 있으면 요청만 적고 2분 안에 안 받아 가면 바로 넘겨받는다(받아 가기와 겹치지 않게 같은 잠금)", () => {
    const sw = part(vm, "switch");
    expect(sw).toMatch(/req\.json/);
    expect(sw).toMatch(/seq 1 60/);
    expect(sw).toMatch(/echo forced > "\$BASE\/req-claim"/);
    expect(sw.indexOf("echo forced")).toBeLessThan(sw.indexOf("standby.sh\" takeover"));
    const cl = part(vm, "claim");
    expect(cl).toMatch(/flock 3/);
    expect(cl).toMatch(/\[ ! -f "\$BASE\/req-claim" \]/);
    expect(sw).toMatch(/abs-standby-switch\.lock/);
  });
  it("넘겨받기는 주인 표시를 먼저 사무실로 적은 뒤 승격하고, 앱 주소는 그다음", () => {
    const t = part(vm, "takeover");
    const promote = t.indexOf("pg_promote");
    expect(t.indexOf("pick_image")).toBeLessThan(promote);
    expect(t.indexOf("withcf dns_owner_office")).toBeLessThan(promote);
    expect(t.indexOf('> "$BASE/owner"')).toBeGreaterThan(promote);
    expect(t.indexOf("dns_to_tunnel")).toBeGreaterThan(t.indexOf("app_up"));
  });
  it("새 버전을 만드는 중이면 바로 앞 버전으로 열되, 되돌리면 안 되는 데이터베이스 바꾸기가 끼면 다 만들 때까지 기다린다", () => {
    const pv = vm.slice(vm.indexOf("prev_ok()"), vm.indexOf("want_ver()"));
    expect(pv).toMatch(/rollback-unsafe:/);
    expect(pv).toMatch(/src\/db\/migrations\//);
    expect(part(vm, "build")).toMatch(/-t "\$IMG:\$want"/);
    expect(part(vm, "build")).toMatch(/app_up/);
  });
  it("집이 살아 있을 때 넘기기: 집 앱·데이터베이스를 깨끗이 닫은 마지막 위치까지 받은 뒤 넘기고, 사무실이 거절하면 집을 다시 연다", () => {
    const h = part(home, "handover");
    expect(h.indexOf("claim office")).toBeLessThan(h.indexOf("stop app jobs caddy tunnel"));
    expect(h.indexOf("stop app jobs caddy tunnel")).toBeLessThan(h.indexOf("CHECKPOINT"));
    expect(h.indexOf("compose stop db")).toBeLessThan(h.indexOf("Latest checkpoint location"));
    expect(h.indexOf("Latest checkpoint location")).toBeLessThan(h.indexOf("standby.sh takeover"));
    expect(h).toMatch(/rc" = 3[^\n]*\n\s*restart_home/);
    expect(home).toMatch(/restart_home\(\) \{\n\s*docker compose up -d db app jobs/);
  });
  it("사무실이 맡는 동안 집은 따라 받고(맞추기 전 집 데이터 통째 보관), 사진은 받아 오기만 한다", () => {
    const f = part(home, "follow");
    expect(f.indexOf("deploy_homecopy")).toBeLessThan(f.indexOf('pg_rewind -D "$DATA" --source'));
    expect(f).toMatch(/standby\.signal/);
    expect(f).toMatch(/abs_home/);
    expect(f).not.toMatch(/--delete/);
    expect(agent).toMatch(/fence\(\) \{[\s\S]*?standby-primary\.sh" follow[\s\S]*?\n\}/);
  });
  it("본래 서버로 전환: 사무실 앱 멈춤 → 마지막 기록까지 받음 → 주인 표시 → 승격 → 앱 주소, 승격 전 실패면 사무실 앱을 다시 켠다", () => {
    const b = part(home, "failback");
    const order = ["claim home", "office-stop", "pg_last_wal_replay_lsn", "home $back", "pg_promote", "rm -f /etc/abs-not-owner", "restart_home", "refollow"].map((x) => b.indexOf(x));
    expect(order.every((x) => x > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(b.slice(0, b.indexOf("pg_promote"))).toMatch(/undo "/);
    expect(b).toMatch(/public_ip/);
    // 사무실 데이터베이스는 다시 따라 받는다(통째 복사 없이), 안 되면 집이 통째로 다시 복사시킨다
    const r = part(vm, "refollow");
    expect(r).toMatch(/pg_rewind/);
    expect(r).toMatch(/rm -f "\$BASE\/db-ready"/);
  });
  it("집 서버는 주인이 아니면 앱을 켜지 않는다(agent 맨 앞·켤 때·새 버전 올리기·DDNS), 돌아온 뒤의 옛 office 글은 무시", () => {
    expect(agent.indexOf("if [ -f /etc/abs-not-owner ]; then fence")).toBeGreaterThan(0);
    expect(agent.indexOf("if [ -f /etc/abs-not-owner ]; then fence")).toBeLessThan(agent.indexOf("cdn-cgi/trace"));
    expect(agent).toMatch(/_abs-owner\.\$SITE_HOST/);
    expect(agent).toMatch(/owner-back/);
    expect(agent).toMatch(/abs-owner-check\.service/);
    expect(readFileSync("deploy/minipc/owner-check.sh", "utf8")).toMatch(/stop app jobs caddy tunnel/);
    const up = readFileSync("deploy/minipc/update.sh", "utf8");
    const guard = up.indexOf("/etc/abs-not-owner");
    expect(guard).toBeGreaterThan(up.indexOf('g reset -q --hard "$new"'));
    expect(guard).toBeLessThan(up.indexOf("up -d"));
    expect(readFileSync("deploy/minipc/ddns.sh", "utf8")).toMatch(/abs-not-owner.*exit 0/);
  });
  it("직원 화면 안내 글은 대기 서버를 말하지 않는다(대표 문구)", () => {
    const sd = readFileSync("src/app/_server-down.tsx", "utf8");
    const sw = readFileSync("public/sw.js", "utf8");
    for (const t of [sd, sw.slice(sw.indexOf("DOWN_PAGE"), sw.indexOf("self.addEventListener(\"fetch\""))]) {
      expect(t).toMatch(/서버 연결이 끊겼습니다/);
      expect(t).toMatch(/복구 중이니 잠시만 기다리십시오/);
      expect(t).toMatch(/기다린 시간/);
    }
    expect(sw.slice(sw.indexOf("DOWN_PAGE"), sw.indexOf("self.addEventListener(\"fetch\""))).not.toMatch(/대기 서버/);
  });
  it("집 스크립트는 root 로 돌며 abs 계정의 코드 폴더를 읽으므로 git 은 hgit(믿는 폴더 표시)로만 부른다(2026-12-22 대기 서버 코드가 멈춘 까닭)", () => {
    const sh = readFileSync("deploy/minipc/standby-primary.sh", "utf8");
    const code = sh.split("\n").filter((l) => !l.trimStart().startsWith("#")).join("\n");
    expect(code).toMatch(/hgit\(\) \{ git -c safe\.directory=/);
    // 사무실 대기 서버 안(sshs "git -C /opt/abs-standby/repo …")은 root 소유라 괜찮다. 집 쪽 git 은 모두 hgit
    const bare = code.replace(/sshs "[^"]*"/g, "").match(/(^|[\s$(;&|])git (?!-c safe)/gm) ?? [];
    expect(bare).toEqual([]);
    expect(code).toMatch(/\[ -n "\$hv" \] && \[ ! -f "\$vm_mark" \]/);
  });
  it("바로 보내기 큐 파일은 inotifywait 가 연 채 쓰므로 옮기거나 새로 만들지 않고 읽은 곳만 옮긴다(2026-12-22 첫 묶음 뒤 멈춤)", () => {
    const sh = readFileSync("deploy/minipc/standby-primary.sh", "utf8");
    const w = sh.slice(sh.indexOf("\nwatch)"), sh.indexOf("\nhandover)"));
    expect(w).not.toMatch(/mv -f "\$Q"/);
    expect(w).not.toMatch(/: > "\$Q"[\s\S]*inotifywait[\s\S]*: > "\$Q"/);
    expect(w).toMatch(/off=\$\(\(off \+ /);
    expect(w).toMatch(/gen:2/);
    // 옛 판(gen 없음)이 돌고 있으면 agent 가 멈추고 새로 띄운다
    expect(readFileSync("deploy/minipc/agent.sh", "utf8")).toMatch(/\.gen \/\/ 0[\s\S]*-lt 2[\s\S]*pkill -f 'standby-primary\\\.sh watch'/);
  });
});

describe("새 버전 만들기 실패 처리(대표 2026-12-23)", () => {
  const upd = readFileSync("deploy/minipc/update.sh", "utf8");
  const agent = readFileSync("deploy/minipc/agent.sh", "utf8");
  it("update.sh 는 까닭을 골라 build-fail.json 에 남기고, 성공하면 지운다", () => {
    const blk = upd.slice(upd.indexOf('g reset -q --hard "$new"'));
    // -q 면 오류 줄이 안 남는다(12-23 15:19 실패 기록에 까닭이 없었음)
    expect(blk).toMatch(/docker compose build app > "\$bout" 2>&1/);
    expect(blk).not.toMatch(/compose build -q/);
    for (const k of ["bkind=disk", "bkind=mem", "bkind=net", "bkind=code", "bkind=unknown"]) expect(blk).toContain(k);
    expect(blk).toMatch(/SIGKILL/);
    expect(blk).toContain("/proc/meminfo");
    expect(blk).toMatch(/rm -f "\$bout" "\$bstate\/build-fail\.json"/);
    // 마지막 줄은 까닭이 든 실패 줄(agent 가 결과 글로 씀)
    expect(blk).toMatch(/btail" \| sed[^\n]*\n\s+rm -f "\$bout"\n[^\n]*\n\s+log "새 버전 만들기 실패\(\$\{bwhy\}\)/);
  });
  it("agent.sh 는 실패를 앱에 보내고, 일시적이면 10분 뒤 한 번 더, 막힌 버전은 예약 자동 올리기도 쉰다", () => {
    expect(agent).toContain('buildFail: $buildFail}');
    expect(agent).toMatch(/elif \[ -n "\$bf_retry" \]; then/);
    expect(agent).toMatch(/-ge 600 \] && bf_retry=1/);
    expect(agent).toMatch(/\[ "\$bf_kind" = unknown \]; \} && \[ "\$bf_n" = 1 \]/);
    expect(agent).toMatch(/if \[ -n "\$bf_block" \]; then\n[^\n]*만들기에 실패한 버전/);
  });
});
