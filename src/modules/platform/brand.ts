// 앱 이름·아이콘 색의 처음 값. 실제로 쓰는 값은 설정 › 앱 설정(회사 전체, modules/platform/app-look.ts)에서 대표가 고친다(2026-12-04).
// 여기 값은 보기 문구(문자 보기 등)와 앱 주소에만 쓴다.
// 법정 양식·견적서·명세서의 '상호' 칸은 이 값이 아니라 설정 › 사업장 정보(loadShopInfo)에서 불러온다.

/** 앱 이름(탭 제목·로그인 화면·머리줄·설치된 앱 이름) */
export const APP_NAME = "제이모터스 자동차공업사";
/** 휴대폰 홈 화면 아이콘 밑에 붙는 짧은 이름(한글 6자 안쪽이어야 잘리지 않는다) */
export const APP_SHORT_NAME = "제이모터스";
/** 운영 주소(도메인) */
export const APP_DOMAIN = "app.jmotors.co.kr";
/** 설치된 앱의 상태줄·첫 화면 색(아이콘 바탕 남색). 아이콘·로고 원본은 scripts/app-icon, public/brand */
export const APP_THEME_COLOR = "#0a3e96";
export const APP_BG_COLOR = "#ffffff";
