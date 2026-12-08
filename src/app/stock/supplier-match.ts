// 업체 이름 찾기(대표 2026-12-08): 회사 형태((주)·주식회사 등)는 빼고, 일부 글자·초성으로 찾는다
import { findIn, normalize } from "../_menu-search";

/** 상호 앞뒤의 회사 형태((주)·㈜·주식회사 등)는 빼고 찾는다(대표 2026-12-08: '동아상사'로 '(주)동아상사'가 찾아져야 함) */
const CORP = /\(주\)|\(유\)|\(합\)|\(사\)|\(재\)|㈜|주식회사|유한회사|합자회사|합명회사/g;
export const bizKey = (s: string) => normalize(s.replace(CORP, ""));
/** 업체 이름이 찾는 말에 맞는지: 회사 형태를 뺀 이름·원래 이름 둘 다 본다. 앞이 맞으면 0, 가운데 맞으면 1, 안 맞으면 -1 */
export function supHit(name: string, q: string) {
  const k = bizKey(q) || normalize(q);
  if (!k) return 0;
  const i = Math.max(-1, findIn(bizKey(name), k));
  const j = findIn(normalize(name), normalize(q));
  if (i === 0 || j === 0) return 0;
  return i > 0 || j > 0 ? 1 : -1;
}

/** 업체 목록 오른쪽에 붙일 말: 등록 상태·긴급 사용·보통 납기(협력업체에 적은 '발주하고 며칠 뒤 오는지', 0일=당일) */
export function supTail(s: { status: string; leadDays?: number | null; emergencyOn?: unknown }, statusLabel: Record<string, string>) {
  return [s.status === "registered" ? "" : `${statusLabel[s.status] ?? s.status}${s.emergencyOn ? "·긴급 사용함" : ""}`, s.leadDays == null ? "" : s.leadDays === 0 ? "납기 당일" : `납기 ${s.leadDays}일`].filter(Boolean).join(" · ");
}
