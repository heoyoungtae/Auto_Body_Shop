// 잠긴 동안 화면을 다시 받지 않기(대표 2026-12-23 "수정 중이었다 해도 그 상태 그대로여야지. 경로변경 없이").
// 잠긴 세션으로 화면을 다시 받으면 서버가 잠금 화면(/lock)으로 보내 버려 보던 화면·쓰던 칸을 잃는다.
// 그래서 잠긴 동안에는 저절로 다시 받기(실시간 반영·새 알림·간격 새로 보기·새 버전 새로 고침)를 모두 멈추고, 풀린 뒤 한 번에 한다.
// - 이 탭의 잠금은 모듈 값, 다른 탭이 잠근 것은 localStorage(lock:on)로 안다(가려진 탭이 탭 사이 알림을 놓쳐도 다시 받지 않게).

const KEY = "lock:on";
let on = false;
const waiters = new Set<() => void>();

function flush() {
  const fs = [...waiters];
  waiters.clear();
  for (const f of fs) {
    try {
      f();
    } catch {
      // 하나가 실패해도 나머지는 한다
    }
  }
}

/** 지금 잠겨 있나(이 탭이든 다른 탭이든) */
export function appLocked(): boolean {
  if (on) return true;
  // TV 현황판 탭은 다른 탭이 잠가도 그대로 돌아간다(잠금 원래 규칙)
  if (typeof location !== "undefined" && location.pathname.startsWith("/tv")) return false;
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** 잠금 덮개가 씌워지거나(true) 풀릴 때(false). 풀리면 미뤄 둔 일을 한다(leaving: 곧 다른 주소로 떠나면 미뤄 둔 일은 버림) */
export function setAppLocked(v: boolean, leaving = false) {
  on = v;
  try {
    if (v) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // 저장 못 해도 이 탭은 모듈 값으로 안다
  }
  if (!v && leaving) waiters.clear();
  if (!v) flush();
}

/** 잠겨 있으면 풀린 뒤에, 아니면 바로 */
export function whenUnlocked(f: () => void) {
  if (!appLocked()) {
    f();
    return;
  }
  waiters.add(f);
}

// 다른 탭에서 풀었는데 탭 사이 알림을 못 받았을 때도 미뤄 둔 일을 한다
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && e.newValue !== "1" && !on) flush();
  });

/** 잠금 전용 화면(/lock)에서 풀었을 때 돌아갈 주소. 앱 안 주소만 받는다(바깥 주소·잠금·로그인 화면은 홈으로) */
export function backAfterLock(next: string | null | undefined): string {
  const s = (next ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\")) return "/home";
  const path = s.split(/[?#]/)[0];
  if (path === "/lock" || path.startsWith("/lock/") || path === "/login" || path.startsWith("/login/") || path.startsWith("/api/")) return "/home";
  return s;
}
