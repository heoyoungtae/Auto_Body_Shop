// 되돌아갈 주소에 알림·오류 문구를 붙이는 규칙(서버 없이 시험할 수 있게 따로 둔다)

/** 주소에 ?key=값을 붙인다. '#부분'이 있으면 그 앞에 넣는다(뒤에 붙이면 ?가 #의 일부가 되어 화면이 안 바뀐다) */
export function withParam(path: string, key: string, message: string) {
  const i = path.indexOf("#");
  const base = i < 0 ? path : path.slice(0, i);
  const hash = i < 0 ? "" : path.slice(i);
  return `${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(message)}${hash}`;
}
