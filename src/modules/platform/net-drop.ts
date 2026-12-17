// 연결 끊김 오류 가려내기(대표 2026-12-17 '진행', 휴대폰 '내 작업' 'TypeError: network error').
// 앱 고장이 아니라 휴대폰 화면 꺼짐·앱 전환·와이파이↔LTE 바뀜으로 서버 답을 받다가(또는 보내다가) 끊긴 것.
// - Chrome: 보내기 전 'Failed to fetch', 받는 도중 'network error'
// - Safari: 'Load failed', 'The network connection was lost.'  - Firefox: 'NetworkError when attempting to fetch resource.'
// - 화면 다시 받기(React 서버 화면 흐름)가 끊기면 'Connection closed.'
// 이런 오류는 오류 화면 대신 '연결이 끊겼습니다'로 안내하고 연결이 돌아오면 다시 받으며, 오류 기록에는 '연결 끊김'으로 따로 쌓고 대표 알림을 보내지 않는다.
const DROP =
  /^(?:TypeError:\s*)?(?:network error|Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?|Connection closed\.?|The Internet connection appears to be offline\.?|net::ERR_[A-Z_]+)$/i;

export function isNetworkDropError(e: unknown): boolean {
  if (!e) return false;
  if (typeof e === "string") return DROP.test(e.trim());
  if (typeof e === "object") {
    const m = (e as { message?: unknown }).message;
    return typeof m === "string" && DROP.test(m.trim());
  }
  return false;
}

/** 끊겼을 때 사람에게 보이는 말 */
export const NET_DROP_TEXT = "서버와 연결이 끊겼습니다. 저장됐는지 확인한 뒤 다시 누르세요";

const NET_KEY = "abs:net-retry";
/** 끊긴 뒤 저절로 다시 받아도 되나(브라우저에서만): 2분 안에 3번까지. 넘으면 '다시 불러오기' 단추만 둔다(되풀이 막기) */
export function netRetryLeft(): boolean {
  try {
    const raw = sessionStorage.getItem(NET_KEY);
    const prev = raw ? (JSON.parse(raw) as { n: number; at: number }) : null;
    const fresh = !prev || Date.now() - prev.at >= 120_000;
    const n = fresh ? 1 : prev.n + 1;
    sessionStorage.setItem(NET_KEY, JSON.stringify({ n, at: fresh ? Date.now() : prev.at }));
    return n <= 3;
  } catch {
    return true;
  }
}
