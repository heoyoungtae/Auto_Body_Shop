// 홈페이지가 손님에게 하는 약속을 지금 설정에 맞춘다(대표 2026-12-08 "점검·계획 1단계 진행").
// 간소화 '최종 검사 전부 합격·도막 측정 생략'(simple.qc_quick)을 켜면 자비 수리 건은 도막 두께를 재지 않는다(보험 건만 잰다, repair/inspect.ts skipFilm).
// 그래서 켜져 있으면 홈페이지도 "모든 차 도막 두께 측정"이라고 말하지 않는다.
import type { Policy } from "@/modules/platform/policy";

/** 모든 수리 건에서 도막 두께를 재는가 */
export const filmAll = (p: Policy) => p["simple.qc_quick"] !== 1;

/** 도막 두께 기준 범위(예: 100~300μm) */
export const filmRange = (p: Policy, dash = "~") => `${p["inspect.film_min_um"]}${dash}${p["inspect.film_max_um"]}μm`;

/** 검사 문장 안에 넣는 도막 구절: 모두 재면 "도막 두께(100~300μm)", 보험 건만 재면 "도막 상태(보험 수리는 두께 100~300μm 측정)" */
export const filmPhrase = (p: Policy) => (filmAll(p) ? `도막 두께(${filmRange(p)})` : `도막 상태(보험 수리는 두께 ${filmRange(p)} 측정)`);
