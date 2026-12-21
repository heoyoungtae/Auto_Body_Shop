#!/usr/bin/env python3
# 사무실 대기 서버 화면(대표 2026-12-21 2단계). 집 미니 PC 가 멈춰 앱이 열리지 않을 때 대표가 여기서 '넘겨받기'를 누른다.
#   - 사무실 PC 브라우저: http://192.168.77.10:8088 (가상 PC 내부 주소), 밖에서는 Tailscale 앱이 깔린 휴대폰으로 http://abs-standby:8088
#   - 집이 정한 시간(처음 3분) 넘게 멈추면 standby.sh tick 이 앱 주소를 이 화면으로 돌린다(클라우드플레어 터널 → notice 칸 → 여기).
#     그때는 누구나 앱 주소로 이 화면을 본다: 직원에게는 안내 글, 대표는 넘겨받기
#   - 누구나 상태(집 서버가 언제부터 응답 없는지·데이터베이스가 어디까지 받았는지)를 볼 수 있다. 바꾸는 것은 없다
#   - 넘겨받기는 앱의 대표 아이디·비밀번호를 넣고 확인 칸에 체크해야 한다(복제본의 비밀번호로 확인, 쓰지 않음)
#   - 틀리면 접속 주소마다 10분에 5번, 모두 합해 10분에 30번까지만 받는다
# 표준 라이브러리만 쓴다(가상 PC 에 따로 깔 것 없음). systemd abs-standby-console 이 띄운다(standby.sh setup).
import hashlib
import hmac
import html
import json
import os
import re
import subprocess
import time
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

BASE = "/opt/abs-standby"
D = f"{BASE}/repo/deploy"
PORT = int(os.environ.get("ABS_CONSOLE_PORT", "8088"))
FAILS: list[tuple[float, str]] = []
LOGIN_RE = re.compile(r"^[a-z0-9._-]{1,40}$")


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


def owner_ok(login: str, password: str) -> bool:
    login = login.strip().lower()
    if not LOGIN_RE.match(login) or not password:
        return False
    stored = psql(
        "SELECT u.password_hash FROM app_user u JOIN user_role r ON r.user_id = u.id "
        "WHERE u.login_id = :'id' AND r.role = 'owner' AND u.active AND u.retired_on IS NULL LIMIT 1;\n",
        id=login,
    )
    return bool(stored) and verify_secret(password, stored)


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


def status() -> dict:
    st = {}
    try:
        st = json.loads(subprocess.run(["bash", f"{BASE}/standby.sh", "state"], capture_output=True, text=True, timeout=30).stdout or "{}")
    except Exception:
        pass
    replay = psql("SELECT coalesce(to_char(pg_last_xact_replay_timestamp() AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI:SS'), '');\n")
    try:
        ok_at = os.stat(f"{BASE}/home-ok").st_mtime
    except Exception:
        ok_at = 0
    return {"st": st, "replay": replay, "homeOkAt": ok_at, "log": read(f"{BASE}/takeover.log").splitlines()[-8:]}


def ago(t: float) -> str:
    if not t:
        return "확인 기록 없음"
    m = int((time.time() - t) // 60)
    return "방금 응답함" if m < 2 else f"{m}분째 응답 없음"


PAGE = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>사무실 대기 서버</title>{refresh}<style>
body{{font-family:system-ui,-apple-system,'Malgun Gothic',sans-serif;margin:0;background:#111418;color:#e8eaed}}
main{{max-width:640px;margin:0 auto;padding:16px}} h1{{font-size:1.3rem}} .card{{background:#1b1f24;border:1px solid #2c323a;border-radius:10px;padding:12px 14px;margin:12px 0}}
dl{{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:0}} dt{{color:#9aa0a6}} .ok{{color:#5bd68a}} .warn{{color:#f2b84b}} .bad{{color:#ff6b6b}}
input[type=text],input[type=password]{{width:100%;box-sizing:border-box;padding:10px;margin:4px 0 10px;border-radius:8px;border:1px solid #3a414a;background:#0f1215;color:#e8eaed;font-size:16px}}
button{{padding:10px 16px;border-radius:8px;border:0;background:#d9534f;color:#fff;font-size:16px}} label{{display:block}} pre{{white-space:pre-wrap;font-size:12px;color:#9aa0a6}}
</style></head><body><main><h1>사무실 대기 서버</h1>{body}</main></body></html>"""


def render(msg: str = "", err: str = "") -> bytes:
    s = status()
    st = s["st"]
    db = st.get("db", "")
    owner = st.get("owner") == "office"
    tk = st.get("takeover") or {}
    running = bool(tk.get("running"))
    home = ago(s["homeOkAt"])
    home_cls = "ok" if home == "방금 응답함" else "bad"
    dbtext = {"streaming": "집에서 실시간으로 받는 중", "connecting": "집과 이어지지 않음(마지막으로 받은 것까지 있음)", "primary": "사무실이 주인"}.get(db, db or "모름")
    e = html.escape
    rows = [
        ("집 서버", f'<span class="{home_cls}">{e(home)}</span>'),
        ("데이터베이스", e(dbtext) + (f" · 마지막으로 받은 변경 {e(s['replay'])}" if s["replay"] and not owner else "")),
        ("사무실 앱", "준비됨" if st.get("app") and st.get("app") == st.get("version") else ("만드는 중" if st.get("building") else "아직 없음")),
        ("지금 주인", '<span class="warn">사무실 대기 서버</span>' if owner else "집 미니 PC"),
    ]
    body = ""
    if os.path.exists(f"{BASE}/notice") and not owner:
        body += '<div class="card warn">집 서버가 응답하지 않아 사무실 대기 서버가 대신 안내하고 있습니다. 대표가 넘겨받으면 1~2분 뒤 같은 주소로 앱을 다시 쓸 수 있습니다. 직원은 잠시 기다리거나 대표에게 연락하세요.</div>'
    body += '<div class="card"><dl>' + "".join(f"<dt>{a}</dt><dd>{b}</dd>" for a, b in rows) + "</dl></div>"
    if msg:
        body += f'<div class="card ok">{e(msg)}</div>'
    if err:
        body += f'<div class="card bad">{e(err)}</div>'
    if tk:
        body += f'<div class="card"><b>넘겨받기</b> {"진행 중" if running else ("끝남" if tk.get("ok") else "멈춤")}: {e(str(tk.get("message", "")))}' + (f"<pre>{e(chr(10).join(s['log']))}</pre>" if s["log"] else "") + "</div>"
    if not owner and not running:
        body += """<div class="card"><b>넘겨받기</b><p>집 미니 PC 가 고장·정전·화재로 오래 멈출 때만 누릅니다. 누르면 사무실 서버가 앱을 열고, 1~2분 뒤 같은 앱 주소로 다시 쓸 수 있습니다.
집 미니 PC 는 다시 켜져도 앱을 열지 않습니다(돌아오기는 영업이 끝난 뒤 앱 설정 › 서버에서).</p>
<form method="post" action="/takeover"><label>앱 아이디(대표)<input type="text" name="login" autocomplete="username" required></label>
<label>앱 비밀번호<input type="password" name="password" autocomplete="current-password" required></label>
<label><input type="checkbox" name="sure" value="1" required> 집 서버가 정말 멈췄고, 사무실 서버로 넘겨받습니다</label><br>
<button type="submit" onclick="return confirm('사무실 서버로 넘겨받을까요?\\n집 서버의 앱은 다시 켜져도 열리지 않습니다.')">넘겨받기</button></form></div>"""
    refresh = '<meta http-equiv="refresh" content="5">' if running else '<meta http-equiv="refresh" content="60">'
    return PAGE.format(refresh=refresh, body=body).encode()


class H(BaseHTTPRequestHandler):
    server_version = "abs-standby"

    def log_message(self, *a):  # 접속 기록은 남기지 않는다(비밀번호가 섞일 일 없게)
        pass

    def send(self, body: bytes, code: int = 200):
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] != "/":
            return self.send(b"", 404)
        self.send(render())

    def do_POST(self):
        if self.path != "/takeover":
            return self.send(b"", 404)
        n = min(int(self.headers.get("Content-Length") or 0), 4096)
        f = {k: v[0] for k, v in parse_qs(self.rfile.read(n).decode("utf-8", "replace")).items()}
        now = time.time()
        ip = (self.headers.get("Cf-Connecting-Ip") or self.client_address[0])[:64]
        FAILS[:] = [x for x in FAILS if now - x[0] < 600]
        if len(FAILS) >= 30 or sum(1 for x in FAILS if x[1] == ip) >= 5:
            return self.send(render(err="비밀번호를 여러 번 틀려 10분 동안 받지 않습니다"), 429)
        if f.get("sure") != "1":
            return self.send(render(err="확인 칸에 체크해 주세요"), 400)
        if not owner_ok(f.get("login", ""), f.get("password", "")):
            FAILS.append((now, ip))
            return self.send(render(err="대표 아이디·비밀번호가 맞지 않습니다"), 403)
        with open(f"{BASE}/takeover.log", "a", encoding="utf-8") as log:
            subprocess.Popen(["bash", f"{BASE}/standby.sh", "takeover"], stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
        time.sleep(1)
        self.send(render(msg="넘겨받기를 시작했습니다. 이 화면은 5초마다 새로 고칩니다."))


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
