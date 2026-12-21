#!/usr/bin/env python3
# 사무실 대기 서버 화면·끊김 알아채기(대표 2026-12-22). systemd abs-standby-console 이 띄운다(standby.sh setup). 표준 라이브러리만 쓴다.
#
# 1) 끊김·고장 알아채기(뒤에서 늘 돎): 본래 서버(집 미니 PC)가 주인일 때 정한 간격(처음 5초)마다 두 길로 묻는다.
#    - 앱: https://<앱 주소>/api/health?w=1 (서버 열쇠로 '저장도 되는지'까지). 연결 3초·답 8초까지 기다림
#    - 집 데이터베이스 문(Tailscale 100.x:5432) 연결 3초
#    앱이 저장까지 되면 '정상'. 둘 다 안 닿고 사무실 인터넷은 되면 '끊김'. 답은 오는데 저장이 안 되거나 5초 넘게 걸리거나,
#    앱은 안 닿는데 집 PC 는 살아 있으면 '고장'. 사무실 인터넷이 끊기면 판단하지 않는다.
#    정한 시간(처음 10초) 넘게 이어지면: 사무실 PC 감시 프로그램이 이 화면을 저절로 띄우고(state.json), 대표 휴대폰에 앱 알림을 한 번
#    (10분 안에는 다시 안 보냄). 공장장 전환을 켰으면 30분이 지나도 전환하지 않았을 때 공장장에게도 한 번.
#    5분 안에 저절로 돌아온 것은 '짧은 끊김'으로 센다(설정 › 서버에 지난 7일 n번 → 잦으면 끊김 판단을 늘림).
# 2) 화면: 사무실 PC 는 http://192.168.77.10:8088, 밖에서는 https://standby.<도메인>(사무실 전용 클라우드플레어 터널).
#    로그인 전에는 로그인 칸만 보인다. 대표(공장장 전환을 켰으면 공장장)만 들어온다. 들어오면 두 서버 상태와 전환 단추 하나.
#    단추는 늘 보인다: 사무실이 주인이 아니면 '대기 서버로 전환', 주인이면 '본래 서버로 전환'. 누르면 확인 창.
#    전환 중에는 '전환 중... 분:초', 끝나면 앱 홈 화면으로 넘어간다. 실패하면 그 자리에 까닭.
# 틀린 비밀번호는 접속 주소마다 10분에 5번, 모두 합해 10분에 30번까지만 받는다.
import base64
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

BASE = os.environ.get("ABS_STANDBY_BASE", "/opt/abs-standby")
D = f"{BASE}/repo/deploy"
PORT = int(os.environ.get("ABS_CONSOLE_PORT", "8088"))
LOCAL_URL = "http://192.168.77.10:8088/"
FAILS: list[tuple[float, str]] = []
SESS: dict[str, dict] = {}
LOCK = threading.Lock()
LOGIN_RE = re.compile(r"^[a-z0-9._-]{1,40}$")
# 설정 › 서버 › 대기 서버(복제본에서 1분마다 읽음). 처음 값: 5초마다 확인, 10초 넘게 안 되면 끊김(대표 2026-12-22)
CFG = {"probeSec": 5, "downSec": 10, "managerSwitch": False}
SLOW_MS = 5000
SHORT_SEC = 300  # 이 안에 저절로 돌아오면 '짧은 끊김'
PUSH_GAP = 600  # 대표 알림은 10분에 한 번까지
MANAGER_AFTER = 1800  # 공장장 전환·알림은 대표가 30분 안에 전환하지 않았을 때
LIVE: dict = {"state": "unknown"}


def dc(*args: str, input_: str | None = None, timeout: int = 20) -> str:
    cmd = ["docker", "compose", "--project-directory", D, "-p", "deploy", "-f", f"{D}/compose.standby.yml", "--env-file", f"{D}/.env", *args]
    try:
        r = subprocess.run(cmd, input=input_, capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip() if r.returncode == 0 else ""
    except Exception:
        return ""


def psql(sql: str, **vars_: str) -> str:
    # 값은 psql 변수(:'이름')로만 넘긴다(글자 그대로 따옴표 처리)
    args = ["exec", "-T", "db", "psql", "-U", "shop", "-d", "shop", "-XtA", "-v", "ON_ERROR_STOP=1"]
    for k, v in vars_.items():
        args += ["-v", f"{k}={v}"]
    return dc(*args, "-f", "-", input_=sql)


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


def read_json(path: str):
    try:
        return json.loads(read(path) or "null")
    except Exception:
        return None


def write_json(path: str, data) -> None:
    tmp = f"{path}.new"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, path)


def pe(key: str) -> str:
    v = ""
    for line in read(f"{BASE}/primary.env").splitlines():
        if line.startswith(key + "="):
            v = line[len(key) + 1 :]
    return v.strip()


def iso(t: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def parse_iso(s: str) -> float:
    try:
        return time.mktime(time.strptime(s, "%Y-%m-%dT%H:%M:%SZ")) - time.timezone
    except Exception:
        return 0.0


def is_owner_office() -> bool:
    return os.path.exists(f"{BASE}/owner")


# ── 끊김·고장 알아채기 ──────────────────────────────────────────────


def tcp_ok(host: str, port: int, timeout: float = 3) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def doh_a(host: str) -> str:
    # 앱 주소의 A 기록(집 공인 주소). 앱 주소가 터널(CNAME)이면 빈 값 → 주소 이름으로 그대로 묻는다
    try:
        req = urllib.request.Request(f"https://cloudflare-dns.com/dns-query?name={host}&type=A", headers={"accept": "application/dns-json"})
        with urllib.request.urlopen(req, timeout=5) as r:
            j = json.loads(r.read().decode())
        for a in j.get("Answer") or []:
            if a.get("type") == 5:  # CNAME 이면 집 공인 주소가 아님
                return ""
        for a in j.get("Answer") or []:
            if a.get("type") == 1 and re.match(r"^\d+\.\d+\.\d+\.\d+$", a.get("data", "")):
                return a["data"]
    except Exception:
        pass
    return ""


def probe_app(host: str, ip: str, token: str, port: int = 443, tls: bool = True) -> dict:
    """앱에 저장까지 되는지 묻는다. kind: ok | slow | bad(답은 옴) | none(닿지 않음)"""
    t0 = time.monotonic()
    try:
        sock = socket.create_connection((ip or host, port), timeout=3)
    except Exception:
        return {"kind": "none", "code": 0, "ms": 0}
    try:
        sock.settimeout(8)
        s = ssl.create_default_context().wrap_socket(sock, server_hostname=host) if tls else sock
        req = f"GET /api/health?w=1 HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nUser-Agent: abs-standby\r\nConnection: close\r\n\r\n"
        s.sendall(req.encode())
        data = b""
        while len(data) < 65536:
            chunk = s.recv(4096)
            if not chunk:
                break
            data += chunk
        s.close()
    except socket.timeout:
        return {"kind": "slow", "code": 0, "ms": int((time.monotonic() - t0) * 1000)}
    except Exception:
        try:
            sock.close()
        except Exception:
            pass
        return {"kind": "bad", "code": 0, "ms": int((time.monotonic() - t0) * 1000)}
    ms = int((time.monotonic() - t0) * 1000)
    head, _, body = data.partition(b"\r\n\r\n")
    m = re.match(rb"HTTP/\d(?:\.\d)? (\d{3})", head)
    code = int(m.group(1)) if m else 0
    # 앱 주소가 클라우드플레어 터널일 때 집이 꺼지면 클라우드플레어가 대신 5xx(530 등)로 답한다 = 집에는 닿지 않음
    if code >= 520 and re.search(rb"(?im)^server:\s*cloudflare", head):
        return {"kind": "none", "code": code, "ms": ms}
    if code == 200 and b'"write":true' in body.replace(b" ", b""):
        return {"kind": "ok" if ms <= SLOW_MS else "slow", "code": code, "ms": ms}
    return {"kind": "bad", "code": code, "ms": ms}


def load_cfg() -> None:
    out = psql("SELECT coalesce(data, '{}'::jsonb)::text FROM app_config WHERE key = 'server_standby';\n")
    try:
        d = json.loads(out) if out else {}
    except Exception:
        return
    p, dn = d.get("probeSec"), d.get("downSec")
    CFG["probeSec"] = int(p) if isinstance(p, (int, float)) and 2 <= p <= 60 else 5
    CFG["downSec"] = int(dn) if isinstance(dn, (int, float)) and 5 <= dn <= 600 else 10
    CFG["managerSwitch"] = d.get("managerSwitch") is True


def push(who: str) -> None:
    with open(f"{BASE}/push.log", "a", encoding="utf-8") as log:
        log.write(time.strftime("%F %T ") + f"휴대폰 알림({who})\n")
        log.flush()
        subprocess.Popen(["bash", f"{BASE}/standby.sh", "push", who], stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)


def add_blip(t: float) -> None:
    lst = read_json(f"{BASE}/blips.json")
    lst = [x for x in (lst if isinstance(lst, list) else []) if isinstance(x, str) and parse_iso(x) > t - 8 * 86400]
    lst.append(iso(t))
    write_json(f"{BASE}/blips.json", lst[-500:])


def monitor() -> None:
    st = {"since": 0.0, "declared": 0.0, "kind": "", "recovered": 0.0, "lastOk": 0.0, "pushedAt": 0.0, "mgrFor": 0.0}
    ip, ip_at, cfg_at = "", 0.0, 0.0
    while True:
        t = time.time()
        try:
            if t - cfg_at >= 60:
                load_cfg()
                cfg_at = t
            host, token = pe("SITE_HOST"), pe("JOBS_TOKEN")
            sw = read_json(f"{BASE}/switch.json") or {}
            if is_owner_office() or not host or not token or not os.path.exists(f"{BASE}/db-ready"):
                # 사무실이 주인이면 사무실 앱을 본다(화면 표시용). 알림은 하지 않는다
                if is_owner_office() and token:
                    a = probe_app("127.0.0.1", "127.0.0.1", token, 3000, False)
                    LIVE.clear()
                    LIVE.update({"mode": "office", "state": "ok" if a["kind"] == "ok" else "broken", "app": a, "at": iso(t)})
                else:
                    LIVE.clear()
                    LIVE.update({"mode": "off", "state": "unknown", "at": iso(t)})
                st.update(since=0.0, declared=0.0, kind="")
            else:
                if t - ip_at >= 60:
                    ip, ip_at = doh_a(host), t
                a = probe_app(host, ip, token)
                dbok = tcp_ok(pe("STANDBY_PRIMARY_HOST") or "127.0.0.9", 5432)
                net = True if a["kind"] != "none" else tcp_ok("1.1.1.1", 443)
                if a["kind"] == "ok":
                    raw = "ok"
                elif not net:
                    raw = "unknown"
                elif a["kind"] in ("bad", "slow") or dbok:
                    raw = "broken"
                else:
                    raw = "down"
                if raw == "ok":
                    if st["declared"]:
                        st["recovered"] = t
                        if t - st["declared"] < SHORT_SEC and not sw.get("running"):
                            add_blip(st["declared"])
                    st.update(since=0.0, declared=0.0, kind="", lastOk=t)
                elif raw != "unknown":
                    if not st["since"]:
                        st["since"] = t
                    st["kind"] = raw
                    if not st["declared"] and t - st["since"] >= CFG["downSec"]:
                        st["declared"] = t
                        st["recovered"] = 0.0
                        st["mgrFor"] = 0.0
                        if t - st["pushedAt"] >= PUSH_GAP and not sw.get("running"):
                            st["pushedAt"] = t
                            push("owner")
                    if st["declared"] and CFG["managerSwitch"] and t - st["since"] >= MANAGER_AFTER and st["mgrFor"] != st["since"] and not sw.get("running"):
                        st["mgrFor"] = st["since"]
                        push("manager")
                LIVE.clear()
                LIVE.update(
                    {
                        "mode": "home",
                        "state": ("ok" if raw == "ok" else ("unknown" if raw == "unknown" else (st["kind"] if st["declared"] else "checking"))),
                        "raw": raw,
                        "since": iso(st["since"]) if st["since"] else "",
                        "declared": iso(st["declared"]) if st["declared"] else "",
                        "recovered": iso(st["recovered"]) if st["recovered"] else "",
                        "lastOk": iso(st["lastOk"]) if st["lastOk"] else "",
                        "app": a,
                        "db": dbok,
                        "net": net,
                        "at": iso(t),
                        "probeSec": CFG["probeSec"],
                        "downSec": CFG["downSec"],
                    }
                )
            write_json(f"{BASE}/live.json", LIVE)
        except Exception as e:  # 감시는 멈추지 않는다
            LIVE.update({"error": str(e)[:200]})
        time.sleep(max(1.0, CFG["probeSec"] - (time.time() - t)))


# ── 화면 ───────────────────────────────────────────────────────────


def verify_secret(secret: str, stored: str) -> bool:
    # 앱(src/modules/auth/crypto.ts hashSecret)과 같은 꼴: scrypt$N$r$p$소금$해시(base64url)
    try:
        algo, n, r, p, salt, h = stored.split("$")
        if algo != "scrypt":
            return False
        pad = lambda s: s + "=" * (-len(s) % 4)  # noqa: E731
        expected = base64.urlsafe_b64decode(pad(h))
        actual = hashlib.scrypt(secret.encode(), salt=base64.urlsafe_b64decode(pad(salt)), n=int(n), r=int(r), p=int(p), maxmem=128 * 1024 * 1024, dklen=len(expected))
        return hmac.compare_digest(expected, actual)
    except Exception:
        return False


def check_login(login: str, password: str) -> str:
    """맞으면 역할(owner | plant_manager), 아니면 빈 값. 공장장은 설정에서 '공장장 전환'을 켰을 때만"""
    login = login.strip().lower()
    if not LOGIN_RE.match(login) or not password:
        return ""
    out = psql(
        "SELECT u.password_hash || ' ' || string_agg(r.role, ',') FROM app_user u JOIN user_role r ON r.user_id = u.id "
        "WHERE u.login_id = :'id' AND r.role IN ('owner', 'plant_manager') AND u.active AND u.retired_on IS NULL GROUP BY u.password_hash LIMIT 1;\n",
        id=login,
    )
    if not out or " " not in out:
        return ""
    stored, roles = out.rsplit(" ", 1)
    if not verify_secret(password, stored):
        return ""
    if "owner" in roles.split(","):
        return "owner"
    return "plant_manager" if CFG["managerSwitch"] else ""


_STATE: dict = {"at": 0.0, "v": {}}


def vm_state() -> dict:
    with LOCK:
        if time.time() - _STATE["at"] < 4:
            return _STATE["v"]
    try:
        v = json.loads(subprocess.run(["bash", f"{BASE}/standby.sh", "state"], capture_output=True, text=True, timeout=30).stdout or "{}")
    except Exception:
        v = {}
    with LOCK:
        _STATE.update(at=time.time(), v=v)
    return v


def mmss(sec: float) -> str:
    sec = max(0, int(sec))
    return f"{sec // 60}분 {sec % 60}초째" if sec >= 60 else f"{sec}초째"


def ups_text(home: dict) -> str:
    u = home.get("ups") if isinstance(home, dict) else None
    if not u:
        return "UPS 없음"
    s = str(u.get("status", ""))
    c = u.get("charge")
    m = u.get("minutes")
    if "ONBATT" in s:
        return f'<span class="warn">정전, UPS로 버티는 중</span> · 배터리 {html.escape(str(c))}% · 약 {html.escape(str(m))}분 남음'
    if "ONLINE" in s:
        return f"전기 정상(UPS 배터리 {html.escape(str(c))}%)"
    return html.escape(s or "UPS 상태 모름")


def can_switch(sess: dict, owner_office: bool) -> str:
    """이 사람이 지금 누를 수 있는가. 아니면 까닭"""
    if sess["role"] == "owner":
        return ""
    if owner_office:
        return "본래 서버로 전환은 대표만 합니다"
    since = parse_iso(LIVE.get("since", "")) if LIVE.get("declared") else 0
    if not since or time.time() - since < MANAGER_AFTER:
        return "공장장은 본래 서버가 30분 넘게 끊기고 대표가 전환하지 않았을 때만 전환합니다"
    return ""


def panel(sess: dict) -> str:
    e = html.escape
    st = vm_state()
    home = read_json(f"{BASE}/home.json") or {}
    sw = read_json(f"{BASE}/switch.json") or {}
    office = is_owner_office()
    now = time.time()
    home_age = now - parse_iso(home.get("at", "")) if home.get("at") else 1e9
    parts = []
    # 본래 서버
    if office:
        f = st.get("follow") or {}
        if f.get("state") == "streaming":
            lag = int(f.get("lagBytes") or 0)
            hs = '<span class="ok">사무실 기록을 따라 받는 중</span>' + ("" if lag < 1_000_000 else f" · {lag // 1_000_000}MB 늦음")
        elif home_age < 180:
            hs = '<span class="warn">켜져 있음 · 아직 따라 받지 않음</span>'
        else:
            hs = '<span class="bad">꺼져 있거나 연결 끊김</span>'
    else:
        s = LIVE.get("state")
        since = parse_iso(LIVE.get("since", "")) if LIVE.get("since") else 0
        if s == "ok":
            hs = '<span class="ok">정상</span>'
        elif s == "down":
            hs = f'<span class="bad">끊김 · 답 없음 {mmss(now - since)}</span>'
        elif s == "broken":
            hs = f'<span class="bad">고장 · {mmss(now - since)}</span>'
        elif s == "checking":
            hs = '<span class="warn">확인 중</span>'
        elif LIVE.get("mode") == "home" and LIVE.get("net") is False:
            hs = '<span class="warn">사무실 인터넷이 끊겨 확인 못 함</span>'
        else:
            hs = "확인 전"
    home_rows = [("상태", hs), ("주인", "" if office else '<b class="ok">● 지금 앱을 맡음</b>'), ("전기", ups_text(home) + ("" if home_age < 180 or not home.get("at") else f' <span class="dim">({int(home_age // 60)}분 전 소식)</span>'))]
    if not office and isinstance(home.get("pending"), int):
        home_rows.append(("사진 보낼 것", f'{home["pending"]}개' if home["pending"] else "없음"))
    # 대기 서버
    db = st.get("db", "")
    if office:
        ok_ = LIVE.get("mode") == "office" and LIVE.get("state") == "ok"
        os_ = '<span class="ok">정상</span>' if ok_ else '<span class="bad">고장 · 앱이 저장하지 못함</span>'
    else:
        os_ = '<span class="ok">정상</span>' if db in ("streaming", "connecting") else f'<span class="bad">고장 · 데이터베이스 {e(db or "모름")}</span>'
    if office:
        rec = "사무실이 주인"
    elif db == "streaming":
        lag = home.get("lagSec")
        rec = "실시간" if not isinstance(lag, (int, float)) or lag < 2 else f"{int(lag)}초 늦음"
    else:
        rec = '<span class="warn">받지 못하는 중(마지막으로 받은 것까지 있음)</span>'
    if st.get("appReady"):
        app = "준비됨"
    elif st.get("appPrev"):
        app = "새 버전 만드는 중(바로 앞 버전으로 열 수 있음)"
    elif st.get("building"):
        app = '<span class="warn">만드는 중(10~20분)</span>'
    else:
        app = '<span class="warn">아직 없음</span>'
    office_rows = [("상태", os_), ("주인", '<b class="ok">● 지금 앱을 맡음</b>' if office else ""), ("기록", rec), ("앱", app)]

    def card(title: str, rows) -> str:
        return f'<div class="card"><h2>{title}</h2><dl>' + "".join(f"<dt>{a}</dt><dd>{b or '—'}</dd>" for a, b in rows) + "</dl></div>"

    if not office and LIVE.get("state") == "ok" and LIVE.get("recovered") and now - parse_iso(LIVE["recovered"]) < 1800 and not sw.get("running"):
        parts.append('<div class="note ok">본 서버가 다시 켜졌습니다. 전환하지 않아도 됩니다.</div>')
    if sw and not sw.get("running") and not sw.get("ok") and now - parse_iso(sw.get("end", "") or sw.get("at", "")) < 3600:
        parts.append(f'<div class="note bad"><b>전환하지 못했습니다.</b> {e(str(sw.get("message", "")))}</div>')
    parts.append('<div class="two">' + card("본래 서버", home_rows) + card("대기 서버", office_rows) + "</div>")
    label = "본래 서버로 전환" if office else "대기 서버로 전환"
    why = can_switch(sess, office)
    running = bool(sw.get("running")) and now - parse_iso(sw.get("updated", "") or sw.get("at", "")) < 900
    data = json.dumps({"running": running, "at": sw.get("at", ""), "msg": sw.get("message", ""), "ok": bool(sw.get("ok")), "dir": sw.get("dir", ""), "end": sw.get("end", "")})
    if not running:
        parts.append(f'<button id="go" data-label="{e(label)}" {"disabled" if why else ""}>{e(label)}</button>' + (f'<p class="dim">{e(why)}</p>' if why else ""))
    return f'<div id="sw" data-sw="{e(data)}"></div>' + "".join(parts)


CSS = """body{font-family:system-ui,-apple-system,'Malgun Gothic',sans-serif;margin:0;background:#111418;color:#e8eaed}
main{max-width:860px;margin:0 auto;padding:16px} h1{font-size:1.25rem;margin:4px 0 12px} h2{font-size:1rem;margin:0 0 8px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px} @media(max-width:640px){.two{grid-template-columns:1fr}}
.card{background:#1b1f24;border:1px solid #2c323a;border-radius:10px;padding:12px 14px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 12px;margin:0} dt{color:#9aa0a6} dd{margin:0}
.ok{color:#5bd68a} .warn{color:#f2b84b} .bad{color:#ff6b6b} .dim{color:#9aa0a6;font-size:.9rem}
.note{border-radius:10px;padding:10px 14px;margin:0 0 12px;background:#1b1f24;border:1px solid #2c323a}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:10px;margin:4px 0 10px;border-radius:8px;border:1px solid #3a414a;background:#0f1215;color:#e8eaed;font-size:16px}
button{padding:12px 18px;border-radius:8px;border:0;background:#d9534f;color:#fff;font-size:16px;margin-top:14px;width:100%} button:disabled{background:#444}
button.plain{background:#3a414a} label{display:block}
dialog{background:#1b1f24;color:#e8eaed;border:1px solid #3a414a;border-radius:12px;max-width:420px} dialog::backdrop{background:#000a}
#prog{text-align:center;font-size:1.4rem;margin:40px 0} form.out{text-align:right} form.out button{width:auto;margin:0;padding:6px 10px;font-size:.85rem;background:#3a414a}"""

JS = """
const $=s=>document.querySelector(s);let timer=null,started=0,goHome=false;
function sw(){try{return JSON.parse($('#sw').dataset.sw)}catch(e){return{}}}
function tick(){const s=Math.max(0,Math.floor((Date.now()-started)/1000));$('#t').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0')}
function show(){const v=sw();if(v.running){started=Date.parse(v.at)||Date.now();$('#panel').hidden=true;$('#prog').hidden=false;$('#pm').textContent=v.msg||'';if(!timer){tick();timer=setInterval(tick,1000)}}
 else{if(timer){clearInterval(timer);timer=null}$('#prog').hidden=true;$('#panel').hidden=false;if(goHome&&v.ok){location.href=APP}}
 const b=$('#go');if(b)b.onclick=()=>{$('#dt').textContent=b.dataset.label;$('#db').textContent=b.dataset.label==='본래 서버로 전환'?BACK:TO;$('#sure').checked=false;$('#dlg').showModal()}}
async function load(){try{const r=await fetch('/panel',{cache:'no-store'});if(r.status===401){location.reload();return}$('#panel').innerHTML=await r.text();show()}catch(e){}}
$('#yes').onclick=async()=>{if(!$('#sure').checked){$('#sure').focus();return}$('#dlg').close();goHome=true;
 const r=await fetch('/switch',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'csrf='+encodeURIComponent(CSRF)+'&sure=1'});
 const m=await r.text();if(!r.ok){alert(m)}load()};
$('#no').onclick=()=>$('#dlg').close();
show();setInterval(()=>load(),sw().running?2000:5000);setInterval(()=>{if(sw().running)load()},2000);
"""


def page(body: str, title: str = "대기 서버") -> bytes:
    return (
        f'<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<meta name="robots" content="noindex"><title>{title}</title><style>{CSS}</style></head><body><main>{body}</main></body></html>'
    ).encode()


def login_page(err: str = "") -> bytes:
    e = html.escape
    return page(
        '<h1>대기 서버</h1><form method="post" action="/login" class="card">'
        '<label>아이디<input type="text" name="login" autocomplete="username" required autofocus></label>'
        '<label>비밀번호<input type="password" name="password" autocomplete="current-password" required></label>'
        + (f'<p class="bad">{e(err)}</p>' if err else "")
        + '<button type="submit" class="plain">로그인</button></form>'
    )


def main_page(sess: dict) -> bytes:
    host = pe("SITE_HOST")
    app = f"https://{host}/" if host else "/"
    to = "본래 서버가 살아 있으면 마지막 기록까지 넘겨받고(잃는 것 없음), 2분 안에 응답이 없으면 바로 넘겨받습니다. 1~3분 뒤 앱 주소로 그대로 씁니다."
    back = "사무실 앱을 잠깐 멈추고 그동안의 기록을 본래 서버로 넘깁니다. 1~3분 뒤 앱 주소로 그대로 씁니다."
    js = f"const APP={json.dumps(app)},CSRF={json.dumps(sess['csrf'])},TO={json.dumps(to)},BACK={json.dumps(back)};" + JS
    body = (
        f'<form class="out" method="post" action="/logout"><button>나가기</button></form><h1>대기 서버</h1>'
        f'<div id="panel">{panel(sess)}</div>'
        '<div id="prog" hidden>전환 중... <b id="t">0:00</b><p class="dim" id="pm"></p></div>'
        '<dialog id="dlg"><h2 id="dt"></h2><p id="db"></p><label><input type="checkbox" id="sure"> 전환합니다</label>'
        '<button id="yes">전환</button><button id="no" class="plain">취소</button></dialog>'
        f"<script>{js}</script>"
    )
    return page(body)


class H(BaseHTTPRequestHandler):
    server_version = "abs-standby"

    def log_message(self, *a):  # 접속 기록은 남기지 않는다(비밀번호가 섞일 일 없게)
        pass

    def remote(self) -> bool:
        return bool(self.headers.get("Cf-Connecting-Ip"))

    def ip(self) -> str:
        return (self.headers.get("Cf-Connecting-Ip") or self.client_address[0])[:64]

    def send(self, body: bytes, code: int = 200, ctype: str = "text/html; charset=utf-8", headers: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def session(self) -> dict | None:
        m = re.search(r"(?:^|;\s*)abs_sb=([A-Za-z0-9_-]{20,80})", self.headers.get("Cookie") or "")
        if not m:
            return None
        s = SESS.get(m.group(1))
        if not s or s["exp"] < time.time():
            SESS.pop(m.group(1), None)
            return None
        return s

    def form(self) -> dict:
        n = min(int(self.headers.get("Content-Length") or 0), 4096)
        return {k: v[0] for k, v in parse_qs(self.rfile.read(n).decode("utf-8", "replace")).items()}

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/state.json":
            # 사무실 PC 감시 프로그램용(이 PC·사무실 PC 에서만, 밖에서는 안 보임): 창을 띄울지
            if self.remote() or self.client_address[0] not in ("127.0.0.1", "192.168.77.1"):
                return self.send(b"", 404)
            alert = bool(LIVE.get("declared")) and LIVE.get("state") in ("down", "broken") and not is_owner_office()
            sw = read_json(f"{BASE}/switch.json") or {}
            body = json.dumps({"alert": alert and not sw.get("running"), "episode": LIVE.get("since", ""), "url": LOCAL_URL}).encode()
            return self.send(body, ctype="application/json")
        s = self.session()
        if path == "/panel":
            if not s:
                return self.send(b"", 401)
            return self.send(panel(s).encode())
        if path != "/":
            return self.send(b"", 404)
        self.send(main_page(s) if s else login_page())

    def do_POST(self):
        path = self.path.split("?")[0]
        f = self.form()
        now = time.time()
        if path == "/login":
            ip = self.ip()
            FAILS[:] = [x for x in FAILS if now - x[0] < 600]
            if len(FAILS) >= 30 or sum(1 for x in FAILS if x[1] == ip) >= 5:
                return self.send(login_page("여러 번 틀려 10분 동안 받지 않습니다"), 429)
            role = check_login(f.get("login", ""), f.get("password", ""))
            if not role:
                FAILS.append((now, ip))
                return self.send(login_page("아이디·비밀번호가 맞지 않거나 이 화면을 쓸 수 없는 계정입니다"), 403)
            tok = secrets.token_urlsafe(32)
            for k in [k for k, v in SESS.items() if v["exp"] < now]:
                SESS.pop(k, None)
            SESS[tok] = {"login": f.get("login", "").strip().lower(), "role": role, "exp": now + 12 * 3600, "csrf": secrets.token_urlsafe(24)}
            cookie = f"abs_sb={tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200" + ("; Secure" if self.remote() else "")
            return self.send(b"", 303, headers={"Location": "/", "Set-Cookie": cookie})
        s = self.session()
        if path == "/logout":
            m = re.search(r"(?:^|;\s*)abs_sb=([A-Za-z0-9_-]{20,80})", self.headers.get("Cookie") or "")
            if m:
                SESS.pop(m.group(1), None)
            return self.send(b"", 303, headers={"Location": "/", "Set-Cookie": "abs_sb=; Path=/; Max-Age=0"})
        if path != "/switch":
            return self.send(b"", 404)
        if not s:
            return self.send("다시 로그인해 주세요".encode(), 401, "text/plain; charset=utf-8")
        if not hmac.compare_digest(f.get("csrf", ""), s["csrf"]) or f.get("sure") != "1":
            return self.send("확인 칸에 체크해 주세요".encode(), 400, "text/plain; charset=utf-8")
        office = is_owner_office()
        why = can_switch(s, office)
        if not why:
            sw = read_json(f"{BASE}/switch.json") or {}
            if sw.get("running") and now - parse_iso(sw.get("updated", "") or sw.get("at", "")) < 900:
                why = "이미 전환하는 중입니다"
        if not why and office:
            # 본래 서버로: 본래 서버가 켜져 있고 사무실 기록을 따라 받고 있어야 한다
            st = vm_state()
            fl = st.get("follow") or {}
            home = read_json(f"{BASE}/home.json") or {}
            if not home.get("at") or now - parse_iso(home["at"]) > 180:
                why = "본래 서버(집 미니 PC)가 꺼져 있거나 인터넷이 끊겨 있습니다. 켜지고 1~2분 뒤 다시 누르세요"
            elif fl.get("state") != "streaming":
                why = "본래 서버가 아직 사무실 기록을 따라 받기 전입니다. 몇 분 뒤 다시 누르세요"
            elif int(fl.get("lagBytes") or 0) > 64_000_000:
                why = "본래 서버가 아직 다 받지 못했습니다. 몇 분 뒤 다시 누르세요"
        if why:
            return self.send(why.encode(), 409, "text/plain; charset=utf-8")
        with open(f"{BASE}/switch.log", "a", encoding="utf-8") as log:
            log.write(time.strftime("%F %T ") + f"전환 단추({s['login']}, {s['role']})\n")
            log.flush()
            subprocess.Popen(["bash", f"{BASE}/standby.sh", "switch", s["login"]], stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
        time.sleep(1)
        with LOCK:
            _STATE["at"] = 0.0
        self.send("시작".encode(), 200, "text/plain; charset=utf-8")


if __name__ == "__main__":
    threading.Thread(target=monitor, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
