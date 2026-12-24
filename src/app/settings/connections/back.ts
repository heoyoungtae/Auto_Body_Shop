// 설정 › 외부 연결에서 보낸 폼은 그 탭으로 돌아간다(다른 주소는 받지 않음)
export const CONN = "/settings/connections";
export function connBack(form: FormData, fallback: string) {
  const b = String(form.get("back") ?? "");
  return /^\/settings\/connections(\?tab=[a-z]+)?$/.test(b) ? b : fallback;
}
