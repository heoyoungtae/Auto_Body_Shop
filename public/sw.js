// 직원 앱 서비스 워커(범위 /). 푸시는 내용 없이 오므로, 로그인 쿠키로 띄울 알림 글을 받아 띄운다(modules/platform/staff-push.ts).
// 앱이 화면에 열려 있으면 그 화면에 알려 클랙슨 소리를 내게 한다(_app-alerts.tsx).
// 화면 저장(오프라인 캐시)은 하지 않는다: 업무 기록은 늘 서버의 지금 값을 본다.
// 서버가 안 닿을 때(대표 2026-12-22): 화면을 새로 열면 "서버 연결이 끊겼습니다" 안내와 기다린 시간을 보이고, 다시 닿으면 저절로 새로 연다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// 대기 서버 화면 주소(app.예.kr → standby.예.kr)
const standbyOrigin = () => {
  const p = self.location.hostname.split(".");
  return p.length >= 3 ? "https://standby." + p.slice(1).join(".") : "";
};

const DOWN_PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>서버 연결 끊김</title>
<style>body{font-family:system-ui,-apple-system,'Malgun Gothic',sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f4f5f7;color:#1f2328}
div{background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:24px;max-width:340px;text-align:center}p{margin:6px 0}.m{color:#6e7781}b{font-variant-numeric:tabular-nums}</style></head>
<body><div><p><strong>서버 연결이 끊겼습니다.</strong></p><p>복구 중이니 잠시만 기다리십시오.</p><p class="m">기다린 시간 <b id="t">0:00</b></p></div>
<script>const s=Date.now();setInterval(()=>{const x=Math.floor((Date.now()-s)/1000);document.getElementById('t').textContent=Math.floor(x/60)+':'+String(x%60).padStart(2,'0')},1000);
setInterval(async()=>{try{const r=await fetch('/api/health',{cache:'no-store'});if(r.ok)location.reload()}catch(e){}},5000);</script></body></html>`;

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(DOWN_PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })));
});

self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) w.postMessage({ type: "staff-push" });
      let list = [];
      let reached = false;
      try {
        const r = await fetch("/api/staff/inbox", { credentials: "include", cache: "no-store" });
        reached = r.ok;
        if (r.ok) list = await r.json();
      } catch (_) {
        /* 아래 기본 글 */
      }
      // 앱 주소에서 글을 못 받으면(서버가 끊겼거나 저장이 안 됨): 대기 서버가 보낸 알림이다(대표 2026-12-22). 대기 서버 화면으로 안내
      if (!reached && standbyOrigin()) list = [{ title: "서버 연결이 끊겼습니다", body: "눌러서 대기 서버 화면을 여세요.", url: standbyOrigin(), id: "server-down" }];
      if (!list.length) list = [{ title: "제이모터스", body: "새 알림이 있습니다. 눌러서 확인해 주세요.", url: "/notifications" }];
      for (const m of list) await self.registration.showNotification(m.title, { body: m.body, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: m.url }, tag: m.id || "staff" });
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/notifications";
  e.waitUntil(
    (async () => {
      if (/^https?:/.test(url)) return self.clients.openWindow(url);
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) if (!new URL(w.url).pathname.startsWith("/my")) return w.navigate(url).then((x) => x && x.focus());
      return self.clients.openWindow(url);
    })(),
  );
});
