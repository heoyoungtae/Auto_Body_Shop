// 차량 전개도(차형 9종): 앞·뒤·위·왼쪽·오른쪽 다섯 면을 펼친 그림 + 안쪽 골격 그림과 부위 구역, 부위 안 3×3 칸.
// 화면(car-map.tsx)과 서버(입고 도면·진단 줄 검사)가 같이 쓰므로 DB·브라우저를 부르지 않는다.
// 그림은 실제 차 모양을 선화로 옮긴 것이다(엠블럼은 지움). 부위 경계는 거칠게 잡고 실루엣으로 잘라 곡선이 되게 한다.
import { type ArtBody, type ArtView, CAR_ART } from "./car-art-data";
import { PICKUP_ART } from "./car-art-pickup";
import { COUPE_ART } from "./car-art-coupe";
import { HATCH3_ART } from "./car-art-hatch3";
import { JEEP_ART } from "./car-art-jeep";
import { MINIVAN_ART } from "./car-art-minivan";
import { ACCENT_ART } from "./car-art-accent";
import { ACCENT_SEDAN_ART } from "./car-art-accent-sedan";
import { GRANDEUR_ART } from "./car-art-grandeur";
import { GRANDEUR_HG_ART } from "./car-art-grandeur-hg";
import { SANTAFE_CM_ART } from "./car-art-santafe-cm";
import { SANTAFE_TM_ART } from "./car-art-santafe-tm";
import { SANTAFE_MX5_ART } from "./car-art-santafe-mx5";
import { SANTAFE_DM_ART } from "./car-art-santafe-dm";
import { PALISADE_ART } from "./car-art-palisade";
import { RAY_ART } from "./car-art-ray";
import { GRANDEUR_IG_ART } from "./car-art-grandeur-ig";
import { SONATA_LF_ART } from "./car-art-sonata-lf";
import { K7_YG_ART } from "./car-art-k7-yg";
import { K7_PREMIER_ART } from "./car-art-k7-premier";
import { CASPER_ART } from "./car-art-casper";
import { TIVOLI_ART } from "./car-art-tivoli";
import { TRAX_CROSSOVER_ART } from "./car-art-trax-crossover";
import { TRAX_ART } from "./car-art-trax";
import { SELTOS_ART } from "./car-art-seltos";
import { SELTOS_FL_ART } from "./car-art-seltos-fl";
import { SONATA_DN8_EARLY_ART } from "./car-art-sonata-dn8-early";
import { K8_ART } from "./car-art-k8";
import { SORENTO_MQ4_ART } from "./car-art-sorento-mq4";
import { MODEL3_ART } from "./car-art-model3";
import { SPORTAGE_NQ5_ART } from "./car-art-sportage-nq5";
import { SONATA_DN8_ART } from "./car-art-sonata-dn8";
import { KONA_SX2_ART } from "./car-art-kona-sx2";
import { KONA_OS_ART } from "./car-art-kona-os";
import { G80_DH_ART } from "./car-art-g80-dh";
import { K5_DL3_ART } from "./car-art-k5-dl3";
import { K5_JF_ART } from "./car-art-k5-jf";
import { IONIQ5_ART } from "./car-art-ioniq5";
import { IONIQ5_FL_ART } from "./car-art-ioniq5-fl";
import { MORNING_JA_ART } from "./car-art-morning-ja";
import { SPARK_M300_ART } from "./car-art-spark-m300";
import { BMW5_G30_ART } from "./car-art-bmw5-g30";
import { AVANTE_MD_ART } from "./car-art-avante-md";
import { SM6_ART } from "./car-art-sm6";
import { G70_ART } from "./car-art-g70";
import { G70_SB_ART } from "./car-art-g70-sb";
import { KORANDO_C300_ART } from "./car-art-korando-c300";
import { GV70_ART } from "./car-art-gv70";
import { VENUE_ART } from "./car-art-venue";
import { GV80_ART } from "./car-art-gv80";
import { TUCSON_NX4_ART } from "./car-art-tucson-nx4";
import { AVANTE_CN7_ART } from "./car-art-avante-cn7";
import { AVANTE_CN7FL_ART } from "./car-art-avante-cn7fl";
import { PILLAR_ART } from "./car-art-pillars";
import { CAR_CUTS } from "./car-art-cuts";
import { type CutZone, CUT_ZONES } from "./car-art-cut-zones";
import { frameArt, FRAME_SHAPES, FRAME_SIL } from "./car-art-frame";
import { sideText } from "./side-words";
import { josa } from "@/modules/platform/josa";

/** frame = 안쪽 골격(위에서 본 골격도, 대표 2026-12-10). 겉 그림 다섯 면 뒤에 따로 */
export const VIEWS = ["right", "top", "left", "front", "rear", "frame"] as const;
export type View = (typeof VIEWS)[number];
export const isView = (s: string): s is View => (VIEWS as readonly string[]).includes(s);

export const VIEW_LABEL: Record<View, string> = {
  right: "조수석 쪽 옆",
  top: "위에서 본 모습",
  left: "운전석 쪽 옆",
  front: "앞모습",
  rear: "뒷모습",
  frame: "안쪽 골격",
};
/** 그림 위 안내(좌우 혼동 방지). 차의 좌우는 운전석·조수석으로 부른다(대표 2026-12-03), '왼쪽·오른쪽'은 그림 속 방향 */
export const VIEW_HINT: Record<View, string> = {
  right: "차 앞이 오른쪽",
  top: "앞이 왼쪽, 위쪽이 조수석",
  left: "차 앞이 왼쪽",
  front: "그림 왼쪽이 조수석",
  rear: "그림 왼쪽이 운전석",
  frame: "범퍼·외판을 떼면 보이는 뼈대, 앞이 왼쪽·위쪽이 조수석",
};

/** 부위 목록. id 는 예전 도면과 같다(저장된 진단 줄·견적이 그대로 읽힘). 사이드실부터는 전개도에서, 적재함은 화물차·픽업 그림에서, 필러는 옆모습에서 새로 생긴 부위 */
export const BODY_PARTS: { id: string; label: string }[] = [
  { id: "f_bumper", label: "앞범퍼" },
  { id: "hood", label: "후드" },
  { id: "windshield", label: "앞유리" },
  { id: "roof", label: "지붕" },
  { id: "rear_glass", label: "뒷유리" },
  { id: "trunk", label: "트렁크·테일게이트" },
  { id: "r_bumper", label: "뒷범퍼" },
  { id: "l_f_fender", label: "왼쪽 앞펜더" },
  { id: "l_f_door", label: "왼쪽 앞도어" },
  { id: "l_r_door", label: "왼쪽 뒷도어" },
  { id: "l_quarter", label: "왼쪽 뒤펜더(쿼터)" },
  { id: "r_f_fender", label: "오른쪽 앞펜더" },
  { id: "r_f_door", label: "오른쪽 앞도어" },
  { id: "r_r_door", label: "오른쪽 뒷도어" },
  { id: "r_quarter", label: "오른쪽 뒤펜더(쿼터)" },
  { id: "l_mirror", label: "왼쪽 사이드미러" },
  { id: "r_mirror", label: "오른쪽 사이드미러" },
  { id: "l_f_wheel", label: "왼쪽 앞바퀴" },
  { id: "r_f_wheel", label: "오른쪽 앞바퀴" },
  { id: "l_r_wheel", label: "왼쪽 뒷바퀴" },
  { id: "r_r_wheel", label: "오른쪽 뒷바퀴" },
  { id: "l_sill", label: "왼쪽 사이드실" },
  { id: "r_sill", label: "오른쪽 사이드실" },
  { id: "l_headlamp", label: "왼쪽 헤드램프" },
  { id: "r_headlamp", label: "오른쪽 헤드램프" },
  { id: "l_taillamp", label: "왼쪽 리어램프" },
  { id: "r_taillamp", label: "오른쪽 리어램프" },
  { id: "grille", label: "그릴" },
  // 화물차·픽업 적재함(픽업은 뒤펜더(쿼터) 자리가 적재함 옆판)
  { id: "l_bed", label: "왼쪽 적재함 옆판" },
  { id: "r_bed", label: "오른쪽 적재함 옆판" },
  { id: "bed_gate", label: "적재함 뒷문" },
  { id: "bed_floor", label: "적재함 바닥" },
  // 필러(차 기둥, 대표 2026-12-03): 옆모습에만. 세단·픽업 A·B·C, 해치백(왜건)·SUV·승합 D까지(뒤측면 유리 뒤쪽, 대표 2026-12-04 기준표), 1톤 화물 A·B
  ...(["l", "r"] as const).flatMap((s) =>
    (["A", "B", "C", "D"] as const).map((k) => ({ id: `${s}_${k.toLowerCase()}_pillar`, label: `${s === "l" ? "왼쪽" : "오른쪽"} ${k}필러` })),
  ),
  // 안쪽 골격(대표 2026-12-10): 법정 성능·상태점검기록부 외판 1랭크 라디에이터 서포트 + 주요 골격 A·B·C랭크. '안쪽 골격' 그림에만
  ...FRAME_PARTS_LIST(),
];
function FRAME_PARTS_LIST(): { id: string; label: string }[] {
  const lr = (id: string, label: string) => [
    { id: `l_${id}`, label: `왼쪽 ${label}` },
    { id: `r_${id}`, label: `오른쪽 ${label}` },
  ];
  return [
    { id: "radiator_support", label: "라디에이터 서포트" },
    { id: "front_panel", label: "프런트 패널" },
    { id: "cross_member", label: "크로스 멤버" },
    ...lr("inside", "인사이드 패널"),
    ...lr("f_member", "앞 사이드 멤버"),
    ...lr("f_wheelhouse", "앞 휠하우스"),
    { id: "dash_panel", label: "대시 패널" },
    { id: "floor_panel", label: "플로어 패널" },
    ...lr("r_wheelhouse", "뒤 휠하우스"),
    ...lr("r_member", "뒤 사이드 멤버"),
    { id: "package_tray", label: "패키지 트레이" },
    { id: "trunk_floor", label: "트렁크 플로어" },
    { id: "rear_panel", label: "리어 패널" },
  ];
}
/** 안쪽 골격 부위(겉 그림에 없고 '안쪽 골격' 그림에만) */
export const isFramePart = (id: string) => FRAME_SHAPES.some((s) => s.part === id);
export const isPart = (id: string) => BODY_PARTS.some((p) => p.id === id);
/** 부위 이름. 좌우는 운전석·조수석으로 보인다(sideText, 대표 2026-12-03). 목록의 label 은 예전 말 그대로 둔다 */
export const partLabel = (id: string) => sideText(BODY_PARTS.find((p) => p.id === id)?.label ?? id);

/**
 * 세부 부위: 그림 칸보다 잘게 나뉜 부품. 고르지 않아도 되고, 목록에 없으면 직접 적는다.
 * 고르면 진단 줄과 견적 줄 이름에 붙는다(예: 앞범퍼(하단 스포일러) 판금).
 */
const SUB = {
  // 2026-12-10 대표 "가능한 한 모든 부위를 예상해 만들어 두라": 자주 쓰는 부착 부품·유리·센서를 더함(앞 차례는 예전 그대로)
  // 2026-12-17 대표 "세부 부위 표준 명칭 목록화": 운영 견적에 쓰였는데 없던 이름을 더하고(PR #597),
  // 이름 규칙 — 세부 부위는 늘 큰 부위 아래에 붙으므로('앞범퍼(가니시)') 이름에 큰 부위 낱말을 다시 넣지 않는다.
  // 예전 이름은 sub-names.ts SUB_RENAMED 로 새 이름에 이어지고(지난 기록은 마이그레이션 0139), 다시 적어도 '표준 이름'으로 바꾸라고 알린다.
  bumperF: ["커버", "하단 스포일러(립)", "그릴 몰딩", "하단 그릴", "안개등 커버", "레일·브래킷", "빔(보강재)", "번호판 브래킷", "주차 센서", "견인 고리 커버", "가니시", "스키드 플레이트", "클래딩", "크롬 몰딩", "엠블럼", "언더커버"],
  bumperR: ["커버", "디퓨저(하단)", "반사판", "레일·브래킷", "빔(보강재)", "스키드 플레이트", "클래딩", "머플러 가니시", "주차 센서", "견인 고리 커버", "가니시", "스텝(밟는 판)", "크롬 몰딩", "언더커버"],
  door: ["외판", "손잡이(캐치)", "몰딩", "창틀(벨트) 몰딩", "유리", "프레임(창틀)", "가니시", "클래딩", "경첩", "안쪽 트림", "상단(눈썹) 몰딩", "엠블럼(글씨)"],
  fender: ["패널", "휠 아치 몰딩", "사이드 리피터", "가니시", "에어 벤트", "라이너(휠하우스 커버)", "클래딩"],
  quarter: ["패널", "휠 아치 몰딩", "주유구 도어", "충전구 도어(전기차)", "유리(삼각창)", "가니시", "라이너(휠하우스 커버)", "클래딩"],
  sill: ["패널(로커)", "스커트", "스텝", "가니시", "몰딩(스커프)"],
  mirror: ["상부 커버", "유리", "방향지시등", "하우징", "카메라", "받침(베이스)", "하부 커버"],
  front: ["유리", "몰딩", "카울 패널(와이퍼 아래)", "와이퍼"],
  lamp: ["렌즈", "하우징", "브래킷", "주간등·방향지시등"],
  wheel: ["림", "캡", "타이어 옆면", "센터 캡", "너트"],
  pillar: ["외판", "몰딩·가니시", "루프 사이드 몰딩", "안쪽 트림"],
  member: ["사이드 멤버", "멤버 끝(크래시 박스)", "엔진 마운트 자리"],
  wheelhouse: ["패널", "쇼크업소버 자리(스트럿 타워)"],
  // 적재함 옆판: 1톤 화물(측판·기둥·로프 고리)과 픽업(휠 아치·주유구·레일)을 같이 쓴다
  bed: ["옆판(측판)", "휠 아치 몰딩", "주유구 도어", "레일·몰딩", "옆판 기둥", "로프 고리", "옆 가드(사이드 가드)", "앞판", "캡 뒤판"],
};
export const SUB_PARTS: Record<string, string[]> = {
  f_bumper: SUB.bumperF,
  r_bumper: SUB.bumperR,
  hood: ["패널", "몰딩", "가니시·에어 스쿠프", "경첩", "워셔 노즐"],
  // 2026-12-25 대표 "부위와 세부부위도 실제 차량 사진으로": K8·투싼 NX4·트랙스 크로스오버 사진에 트렁크(테일게이트)에 붙은 리어램프·가로 라이트 바가 있음
  trunk: ["리드(패널)", "스포일러", "번호판 가니시", "엠블럼", "유리", "후방 카메라", "손잡이", "보조 제동등", "안쪽 리어램프", "가운데 램프(라이트 바)", "뒷 와이퍼", "경첩", "안쪽 트림"],
  roof: ["패널", "루프랙", "선루프 주변", "몰딩", "선루프 유리", "스포일러", "안테나", "루프 레일", "파노라마 유리", "탑실링(천장 내장)"],
  windshield: SUB.front,
  rear_glass: ["유리", "몰딩", "열선", "뒷 와이퍼"],
  grille: ["그릴", "엠블럼", "몰딩", "전방 카메라·레이더 커버"],
  l_bed: SUB.bed,
  r_bed: SUB.bed,
  bed_gate: ["판", "손잡이", "잠금 고리", "경첩", "후방 카메라", "뒷 가드(리어 가드)"],
  bed_floor: ["바닥판", "보강재", "라이너", "덮개", "롤바(스포츠바)"],
  radiator_support: ["라디에이터 서포트", "후드 잠금 고리 자리", "헤드램프 받침"],
  front_panel: ["패널(용접)", "보강판"],
  cross_member: ["앞 크로스 멤버", "뒤 크로스 멤버", "서브 프레임"],
  dash_panel: ["패널", "카울 안쪽"],
  floor_panel: ["패널", "센터 터널", "시트 크로스 멤버"],
  package_tray: ["패키지 트레이"],
  trunk_floor: ["패널", "스페어타이어 자리"],
  rear_panel: ["패널(백 패널)", "보강판"],
  ...Object.fromEntries(
    ["l", "r"].flatMap((s) => [
      [`${s}_inside`, ["패널(에이프런)", "보강판"]],
      [`${s}_f_member`, SUB.member],
      [`${s}_r_member`, SUB.member],
      [`${s}_f_wheelhouse`, SUB.wheelhouse],
      [`${s}_r_wheelhouse`, SUB.wheelhouse],
      [`${s}_f_door`, SUB.door],
      [`${s}_r_door`, SUB.door],
      [`${s}_f_fender`, SUB.fender],
      [`${s}_quarter`, SUB.quarter],
      [`${s}_sill`, SUB.sill],
      [`${s}_mirror`, SUB.mirror],
      [`${s}_headlamp`, SUB.lamp],
      [`${s}_taillamp`, SUB.lamp],
      [`${s}_f_wheel`, SUB.wheel],
      [`${s}_r_wheel`, SUB.wheel],
      ...["a", "b", "c", "d"].map((k) => [`${s}_${k}_pillar`, SUB.pillar]),
    ]),
  ),
};

// ── 손상 기호와 부위 ────────────────────────────────
// 기호 D 찌그러짐·S 긁힘·C 깨짐·크랙·R 부식·W 휠 긁힘(O 수리 대상은 어디든). 대표 지적 2026-11-19: 휠 긁힘이 아무 데나 찍힘
/** 바퀴(휠) 부위인가 */
export const isWheel = (part: string) => part.endsWith("_wheel");
/** 유리·램프(유리·플라스틱 렌즈): 찌그러짐·부식은 없고 깨짐·긁힘만 */
export const isGlassy = (part: string) => /^(windshield|rear_glass|[lr]_(head|tail)lamp)$/.test(part);
/**
 * 이 부위에 찍을 기호. 바퀴에 '긁힘'을 고르면 '휠 긁힘'으로 바꾸고, 맞지 않는 짝(휠 긁힘을 차체에, 찌그러짐·부식을 유리·램프에)은 null.
 */
export function kindFit<K extends string>(part: string, kind: K): K | "W" | null {
  if (kind === "O") return kind;
  if (isWheel(part)) return kind === "S" ? "W" : kind;
  if (kind === "W") return null;
  if (isGlassy(part) && (kind === "D" || kind === "R")) return null;
  return kind;
}
/** 기호를 찍을 수 없는 까닭(화면 안내) */
export function kindWhy(kind: string): string {
  if (kind === "W") return "휠 긁힘은 바퀴(휠)에만 찍을 수 있습니다";
  if (kind === "D" || kind === "R") return `${kind === "D" ? "찌그러짐" : "부식"}${josa(kind === "D" ? "찌그러짐" : "부식", "은")} 유리·램프에 찍을 수 없습니다(깨짐·크랙이나 긁힘을 고르세요)`;
  return "이 부위에는 찍을 수 없는 손상입니다";
}

/** 부위 이름 + 세부 부위: '앞범퍼(하단 스포일러)' */
export const partName = (part: string, sub?: string | null) => (sub ? `${partLabel(part)}(${sub})` : partLabel(part));

// ── 그림 ─────────────────────────────────────────────

/** 차형. 그림(실루엣·부위 경계)이 차형마다 다르고, 부위 id 는 같이 쓴다(화물차·픽업만 적재함 부위가 있음) */
export const BODY_TYPES = { sedan: "세단(아반떼 AD)", hatch: "해치백(i30)", hatch3: "해치백 3도어(미니 쿠퍼)", ray: "해치백(레이)", accent: "해치백(엑센트)", accent_sedan: "세단(엑센트)", morning_ja: "해치백(모닝 JA)", spark_m300: "해치백(스파크 M300)", grandeur: "세단(그랜저)", grandeur_hg: "세단(그랜저 HG)", grandeur_ig: "세단(그랜저 IG)", sonata_lf: "세단(쏘나타 LF)", k7_yg: "세단(K7 YG)", k7_premier: "세단(K7 프리미어)", k8: "세단(K8)", model3: "세단(모델 3)", sonata_dn8: "세단(쏘나타 디 엣지)", sonata_dn8_early: "세단(쏘나타 DN8 전기형)", g80_dh: "세단(G80 DH)", k5_dl3: "세단(K5 DL3)", k5_jf: "세단(K5 JF)", bmw5_g30: "세단(5시리즈 G30)", avante_md: "세단(아반떼 MD)", sm6: "세단(SM6)", g70: "세단(G70)", g70_sb: "세단(G70 슈팅브레이크)", avante_cn7: "세단(아반떼 CN7)", avante_cn7fl: "세단(아반떼 CN7 부분변경)", suv: "SUV(싼타페 TM 전기형)", santafe_cm: "SUV(싼타페 CM)", santafe_dm: "SUV(싼타페 DM)", santafe_tm: "SUV(싼타페 TM 부분변경)", santafe_mx5: "SUV(싼타페 MX5)", palisade: "SUV(팰리세이드)", casper: "SUV(캐스퍼)", tivoli: "SUV(티볼리)", trax_crossover: "SUV(트랙스 크로스오버)", trax: "SUV(트랙스)", seltos: "SUV(셀토스)", seltos_fl: "SUV(더 뉴 셀토스)", tucson_nx4: "SUV(투싼 NX4)", sorento_mq4: "SUV(쏘렌토 MQ4)", sportage_nq5: "SUV(스포티지 NQ5)", kona_sx2: "SUV(코나 SX2)", kona_os: "SUV(코나 OS)", ioniq5: "SUV(아이오닉 5)", ioniq5_fl: "SUV(더 뉴 아이오닉 5)", korando_c300: "SUV(코란도 C300)", gv70: "SUV(GV70)", venue: "SUV(베뉴)", gv80: "SUV(GV80)", jeep: "지프(랭글러)", minivan: "미니밴(카니발)", van: "승합(스타렉스)", pickup: "픽업(콜로라도)", truck: "화물(봉고 III)", coupe: "쿠페(제네시스 쿠페)" } as const;
export type BodyType = keyof typeof BODY_TYPES;
export const isBodyType = (s: string | null | undefined): s is BodyType => !!s && s in BODY_TYPES;

/**
 * 차종 이름 → 차형 낱말(흔한 국산·수입 모델). 설정 › 견적 기준 › 차형·구분 낱말에서 고친다(대표 2026-12-04 "앱 안의 기준을 모두 설정으로").
 * 이 차례대로 보고 처음 걸린 차형을 쓴다: 세단(예외) → 픽업(1톤 화물보다 먼저, '픽업트럭'이 '트럭'에 걸리지 않게) → 화물 → 미니밴(승합보다 먼저) → 승합 → 엑센트 해치백 → 엑센트 세단 → 그랜저 HG(그랜저보다 먼저) → 그랜저 → 아반떼 CN7 부분변경(CN7보다 먼저) → 아반떼 CN7 → 쿠페 → 지프(SUV보다 먼저) → SUV → 레이(해치백보다 먼저) → 해치백 → 3도어.
 * 낱말은 띄어쓰기 없이 적고(이름의 띄어쓰기는 무시), 영문·숫자 두 글자 이하(X5·Q7)는 뒤에 다른 글자가 붙으면 안 걸린다. 모르면 null(세단으로 그림)
 */
export const BODY_WORD_ORDER = ["sedan", "pickup", "truck", "minivan", "van", "accent", "accent_sedan", "grandeur_ig", "grandeur_hg", "grandeur", "sonata_lf", "sonata_dn8_early", "sonata_dn8", "k8", "g80_dh", "model3", "k5_dl3", "k5_jf", "bmw5_g30", "sm6", "g70_sb", "g70", "k7_premier", "k7_yg", "avante_cn7fl", "avante_cn7", "avante_md", "coupe", "jeep", "santafe_mx5", "santafe_tm", "santafe_dm", "santafe_cm", "palisade", "casper", "tucson_nx4", "sorento_mq4", "sportage_nq5", "kona_sx2", "kona_os", "ioniq5_fl", "ioniq5", "korando_c300", "gv70", "gv80", "venue", "seltos_fl", "seltos", "suv", "trax_crossover", "trax", "tivoli", "ray", "morning_ja", "spark_m300", "hatch", "hatch3"] as const satisfies readonly BodyType[];
export type BodyWords = Record<(typeof BODY_WORD_ORDER)[number], string[]>;
const range = (pre: string, from: number, to: number, post = "") => Array.from({ length: to - from + 1 }, (_, i) => `${pre}${from + i}${post}`);
export const DEFAULT_BODY_WORDS: BodyWords = {
  // 아이오닉 6은 세단(해치백 '아이오닉'보다 먼저)
  sedan: ["아이오닉6"],
  pickup: ["픽업", "렉스턴스포츠", "렉스턴칸", "코란도스포츠", "액티언스포츠", "무쏘", "타스만", "콜로라도", "레인저", "타코마", "프론티어", "힐럭스", "나바라", "트리톤", "글래디에이터", "사이버트럭", "F150", "F-150", "실버라도", "툰드라", "램1500"],
  truck: ["포터", "봉고", "라보", "마이티", "트럭", "화물"],
  // 미니밴(대표 2026-12-24 카니발 그림): 2열 슬라이딩 도어·세로 뒷문의 승용 미니밴. 승합(스타렉스·쏠라티 등 상자꼴)보다 먼저 본다
  minivan: ["카니발", "스타리아", "트라제", "오딧세이", "시에나", "알파드", "벨파이어"],
  van: ["스타렉스", "쏠라티", "그랜드스타렉스", "코란도투리스모", "로디우스", "마스터", "스프린터", "PV5"],
  suv: ["싼타페", "투싼", "코나", "넥쏘", "아이오닉9", "쏘렌토", "스포티지", "모하비", "니로", "EV3", "EV5", "EV6", "EV9", "쏘울", "토레스", "렉스턴", "코란도", "티볼리에어", "액티언", "QM6", "그랑콜레오스", "XM3", "아르카나", "트레일블레이저", "이쿼녹스", "트래버스", "타호", "GV60", ...range("X", 1, 7), "GLA", "GLB", "GLC", "GLE", "GLS", ...range("Q", 2, 8), ...range("XC", 4, 9, "0"), "RAV4", "CR-V", "CRV", "티구안", "투아렉", "레인지로버", "디스커버리", "체로키", "모델Y", "모델X"],
  // 지프(각진 SUV, 대표 2026-12-19 "지프 차형"): 뒷문에 스페어 타이어를 단 상자꼴 오프로더. 랭글러 글래디에이터는 픽업(먼저 본다)
  jeep: ["랭글러", "브롱코", "디펜더", "G클래스", "G바겐", "지바겐", "G63", "G500", "짐니", "FJ크루저"],
  // 엑센트(대표 2026-12-24 현대 엑센트 도면): 5도어 해치백 이름(위트·5도어·해치백)이면 해치백, 그 밖의 엑센트는 세단.
  // 해치백을 먼저 본다(일반 해치백 낱말 '5도어'보다도 먼저)
  accent: ["엑센트위트", "액센트위트", "엑센트5도어", "액센트5도어", "엑센트해치", "액센트해치", "엑센트HB", "액센트HB"],
  accent_sedan: ["엑센트", "액센트", "베르나", "솔라리스"],
  // 그랜저(대표 2026-12-25 그랜저 HG(아제라 2012)·GN7(2023) 도면, IG는 같은 날 운영 차 많은 차례로 새로 그림): 세대 이름이 있으면 그 세대 그림, 그 밖의 그랜저는 GN7 그림.
  // IG·부분변경(더 뉴 그랜저 2019)을 먼저, 다음 HG(수출명 아제라)를 본다
  grandeur_ig: ["그랜저IG", "그랜져IG", "IG그랜저", "IG그랜져", "더뉴그랜저", "더뉴그랜져"],
  grandeur_hg: ["아제라", "그랜저HG", "그랜져HG", "HG그랜저", "HG그랜져", "HG240", "HG300", "HG330"],
  grandeur: ["그랜저", "그랜져", "GN7"],
  // 쏘나타 LF(2014~2019, 부분변경 뉴 라이즈 포함): 세대 이름이 있을 때만. 세대 없는 '쏘나타'는 세단 그대로
  sonata_lf: ["LF쏘나타", "쏘나타LF", "LF소나타", "소나타LF", "뉴라이즈"],
  // K7 YG(2016~2021): 부분변경 K7 프리미어(2019)는 따로 그림. 프리미어를 먼저 본다. 세대 없는 'K7'은 세단 그대로(VG가 섞임)
  k7_premier: ["K7프리미어"],
  k7_yg: ["올뉴K7", "K7YG", "YGK7"],
  // 아반떼(대표 2026-12-25 아반떼 AD(2017)·CN7(2021)·CN7 부분변경(2024) 도면): AD는 원래 세단 그림과 같은 도면이라 세대 없는 '아반떼'는 세단 그대로.
  // CN7·올 뉴 아반떼·아반떼 N은 CN7 그림, CN7 부분변경(더 뉴 아반떼 CN7)은 부분변경 그림. '더 뉴 아반떼'만 있으면 MD·AD 어느 쪽인지 몰라 세단. 부분변경을 먼저 본다
  avante_cn7fl: ["아반떼CN7FL", "아반떼CN7부분변경", "CN7FL", "CN7부분변경", "더뉴아반떼CN7", "더뉴아반떼(CN7"],
  avante_cn7: ["아반떼CN7", "아반떼(CN7", "CN7", "올뉴아반떼", "아반떼N"],
  // 싼타페·팰리세이드 세대별 그림(대표 2026-12-25 도면). 보통은 차종 표(설정 › 차종) 세대 줄의 차형을 쓰고, 표에 안 이어진 차만 이 낱말로 본다.
  // 세대가 이름에 없는 '싼타페'는 SUV 기본 그림(TM 처음 모양 도면). DM(3세대, 부분변경 '싼타페 더 프라임')은 12-25 도면으로 따로 그림
  santafe_mx5: ["디올뉴싼타페", "싼타페MX5", "싼타페(MX5)"],
  santafe_tm: ["더뉴싼타페", "싼타페TM", "싼타페(TM)"],
  santafe_dm: ["싼타페DM", "싼타페(DM)", "싼타페더프라임", "더프라임싼타페"],
  santafe_cm: ["싼타페CM", "싼타페(CM)", "더스타일싼타페", "싼타페더스타일"],
  // 팰리세이드 1세대(LX2) 그림. 2세대(LX3, 2025~)는 차종 표 줄이 SUV
  palisade: ["팰리세이드", "펠리세이드"],
  // 캐스퍼(AX1, 2021~): 2024 일반 캐스퍼 그림. 일렉트릭도 같은 모양으로 본다
  casper: ["캐스퍼"],
  // 티볼리(X100, 2015~): 2020 베리 뉴 티볼리 그림(판 모양이 같아 첫 모양·아머도). 긴 티볼리 에어는 SUV 낱말에 두어 SUV 그림(SUV를 먼저 본다)
  tivoli: ["티볼리"],
  trax_crossover: ["트랙스크로스오버"],
  trax: ["트랙스"],
  // 더 뉴 셀토스(2023.7~ 부분변경): 처음 참고 그림(빨간 빛줄·넓은 그릴). 차종 표 셀토스 줄에 이은 차도 이름에 '더 뉴'가 있으면 이 그림(NAME_OVER_MODEL, 대표 2026-12-27)
  seltos_fl: ["더뉴셀토스", "셀토스부분변경"],
  seltos: ["셀토스"],
  k8: ["K8"],
  tucson_nx4: ["디올뉴투싼", "투싼NX4", "NX4투싼"],
  // 세 번째 묶음(대표 2026-12-25 "차례대로 차형을 만들자"): 세대 이름이 있을 때만. 보통은 차종 표 세대 줄의 차형을 쓴다
  // 쏘나타 DN8 그림은 부분변경(디 엣지, 2024) 모양 — 처음 모양(2019)도 판 나눔이 같아 함께 쓴다
  // 쏘나타 DN8 전기형(2019~2022, 센슈어스 2019 도면·카탈로그): 디 엣지(2023~)와 앞·뒤 끝·휠이 다름
  sonata_dn8_early: ["쏘나타DN8전기형", "소나타DN8전기형", "DN8전기형"],
  sonata_dn8: ["쏘나타DN8", "소나타DN8", "DN8", "쏘나타디엣지", "소나타디엣지"],
  // G80 DH(2016~2020)·현대 제네시스 DH(2014~2016)는 같은 차체. 세대 없는 'G80'은 RG3가 섞여 세단 그대로
  g80_dh: ["G80DH", "G80(DH", "제네시스DH", "DH제네시스", "제네시스(DH"],
  model3: ["모델3", "Model3"],
  sorento_mq4: ["쏘렌토MQ4", "쏘렌토(MQ4", "MQ4"],
  sportage_nq5: ["스포티지NQ5", "스포티지(NQ5", "NQ5", "디올뉴스포티지"],
  // 코나 2세대(SX2, 2023~ '디 올 뉴 코나')를 먼저, 1세대(OS, 2017~2023, 부분변경 '더 뉴 코나') 다음
  kona_sx2: ["코나SX2", "코나(SX2", "SX2", "디올뉴코나"],
  // K5 3세대(DL3, 2019~)·2세대(JF, 2015~2019, 2016 부분변경 전 그림). 세대 이름이 있을 때만
  k5_dl3: ["K5DL3", "K5(DL3", "DL3", "K53세대", "K5하이브리드3세대", "3세대K5"],
  k5_jf: ["K5JF", "K5(JF", "K52세대", "K5하이브리드2세대", "2세대K5"],
  // 아이오닉 5(NE, 2021~): 2024 부분변경 그림. 휠 아치·사이드실 몰딩은 회색(칠 안 함)
  // 더 뉴 아이오닉 5(2025년식부터, 대표 2026-12-29 카드): 앞·뒤 범퍼·전장이 다름. 차종 표 아이오닉 5 줄은 연식으로 나눔(YEAR_SPLIT)
  ioniq5_fl: ["더뉴아이오닉5", "아이오닉5부분변경"],
  ioniq5: ["아이오닉5"],
  kona_os: ["코나OS", "코나(OS", "OS코나", "더뉴코나"],
  // 네 번째 묶음(대표 2026-12-26 "진행"): 보통은 차종 표 세대 줄의 차형을 쓰고, 표에 안 이어진 차만 이 낱말로 본다
  // 5시리즈 G30 그림은 2017(부분변경 전) 모양. 세대 이름이 있을 때만
  bmw5_g30: ["5시리즈G30", "5시리즈(G30", "G30"],
  // SM6(LFD, 2016~): 르노 탈리스만 2019 부분변경 그림
  sm6: ["SM6", "탈리스만"],
  // G70(IK, 2017~): 2021 부분변경 세단 그림
  g70: ["G70"],
  // G70 슈팅브레이크(2021~, 왜건): 2022 그림. 앞·도어는 세단과 같고 지붕 뒤·테일게이트만 다름. 차종 표 G70 줄에 이은 차도 이름에 '슈팅브레이크'가 있으면 이 그림(NAME_OVER_MODEL)
  g70_sb: ["G70슈팅브레이크", "G70(슈팅브레이크", "G70왜건"],
  // 아반떼 MD(2010~2015): 2014 부분변경 그림. '더 뉴 아반떼'는 MD·AD 부분변경 이름이 같아 세단 그대로(차종 표 세대 줄을 따른다)
  avante_md: ["아반떼MD", "아반떼(MD", "MD아반떼"],
  // 코란도 C300(2019~, 뷰티풀 코란도). 세대 없는 '코란도'는 SUV 그대로(C200 등이 섞임)
  korando_c300: ["코란도C300", "코란도(C300", "뷰티풀코란도"],
  gv70: ["GV70"],
  // GV80(JX1): 2024 부분변경 그림
  gv80: ["GV80"],
  venue: ["베뉴"],
  // 모닝 JA(2017~, 부분변경 모닝 어반 2020): 2021 GT라인 그림. 세대 없는 '모닝'은 해치백 그대로
  morning_ja: ["모닝JA", "모닝(JA", "JA모닝", "올뉴모닝", "모닝어반"],
  // 스파크 M300(2011~2015): 2011 그림. 다음 세대 '더 넥스트 스파크'(M400)는 해치백 그대로
  spark_m300: ["스파크M300", "스파크(M300", "M300"],
  // 쿠페(2도어, 2026-12-10): 뒷도어가 없는 차
  coupe: ["쿠페", "투스카니", "티뷰론", "제네시스쿠페", "포르테쿱", "쿱", "머스탱", "카마로", "콜벳", "BRZ", "GR86", "MX-5", "Z4", "TT"],
  // 레이(대표 2026-12-25 차형): 상자꼴 경차, 조수석 2열 슬라이딩 도어. 해치백보다 먼저 본다
  ray: ["레이"],
  // 미니 5도어(F55)·클럽맨(F54·R55)은 문이 넷이라 해치백(3도어보다 먼저 본다)
  hatch: ["i30", "i40", "벨로스터", "프라이드", "모닝", "스파크", "클리오", "골프", "폴로", "프리우스", "모델3P", "아이오닉", "왜건", "투어링", "에스테이트", "슈팅브레이크", "5도어", "클럽맨", "F55", "F54", "R55"],
  // 3도어 해치백(2026-12-15): 앞문만 있는 해치백. 미니 쿠퍼 3도어(R50·R53·R56·F56)가 대표(제조사 칸 '미니'도 함께 본다)
  hatch3: ["3도어", "미니", "MINI", "쿠퍼", "R50", "R53", "R56", "F56"],
};
const esc = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 낱말 → 찾는 식(글자 사이 띄어쓰기 무시, 짧은 영문·숫자는 뒤 경계) */
function wordRe(w: string) {
  const t = w.replace(/\s+/g, "");
  const body = [...t].map(esc).join("\\s*");
  return new RegExp(/^[A-Za-z0-9-]{1,2}$/.test(t) ? `${body}(?![A-Za-z0-9])` : body, "i");
}
const reCache = new Map<string, RegExp>();
const re = (w: string) => reCache.get(w) ?? (reCache.set(w, wordRe(w)), reCache.get(w)!);
export function bodyGuess(model: string | null | undefined, words: BodyWords = DEFAULT_BODY_WORDS): BodyType | null {
  // 저장된 낱말(설정)에 새 차형이 없으면 처음 낱말로 본다
  const m = (model ?? "").trim();
  if (!m) return null;
  for (const t of BODY_WORD_ORDER) if ((words[t] ?? DEFAULT_BODY_WORDS[t]).some((w) => w && re(w).test(m))) return t === "sedan" ? null : t;
  return null;
}
/** 짐작에 쓰는 이름: 제조사 + 차종(대표 2026-12-15 미니 쿠퍼가 세단으로 그려짐 — 제조사 칸 '미니'를 안 봤다) */
export const bodyName = (v: { model?: string | null; maker?: string | null } | null | undefined) => [v?.maker, v?.model].filter((x) => x && x.trim()).join(" ");
/**
 * 공용 그림(대표 2026-12-25 "추천대로"): 전용 그림이 없는 차가 쓰는 그림을 차급마다 설정에서 고른다(설정 › 차종 '공용 그림').
 * 차종 표 줄의 차형 칸에 '*sedan' 처럼 적으면 '공용(세단)' = 지금 설정의 세단 공용 그림. 차형 칸이 비었고 이름으로도 모르면 '모를 때' 그림.
 */
export const SHARED_CLASSES = { sedan: "세단", suv: "SUV", hatch: "해치백·왜건", van: "승합", truck: "소형 화물", unknown: "모를 때" } as const;
export type SharedClass = keyof typeof SHARED_CLASSES;
export type SharedBody = Record<SharedClass, BodyType>;
/** 처음 값 = 예전과 같은 그림(차급 이름이 같은 그림, 모를 때는 세단) */
export const DEFAULT_SHARED_BODY: SharedBody = { sedan: "sedan", suv: "suv", hatch: "hatch", van: "van", truck: "truck", unknown: "sedan" };
export const normSharedBody = (raw: unknown): SharedBody => {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries((Object.keys(DEFAULT_SHARED_BODY) as SharedClass[]).map((k) => [k, isBodyType(d[k] as string) ? (d[k] as BodyType) : DEFAULT_SHARED_BODY[k]])) as SharedBody;
};
/** 차종 표 차형 칸의 '공용(차급)' 값('*sedan' 등, 모를 때는 칸을 비움) */
export const sharedKeyOf = (s: string | null | undefined): Exclude<SharedClass, "unknown"> | null => {
  const k = s?.startsWith("*") ? s.slice(1) : "";
  return k && k !== "unknown" && k in SHARED_CLASSES ? (k as Exclude<SharedClass, "unknown">) : null;
};
/** 차종 표 차형 칸에 넣을 수 있는 값: 전용 그림(차형 id) 또는 공용(차급) */
export const isModelBody = (s: string | null | undefined) => isBodyType(s) || !!sharedKeyOf(s);
/** 차종 표 차형 칸 글: 전용은 그림 이름, 공용은 '공용(세단) → 지금 그림' */
export const modelBodyText = (s: string | null | undefined, shared: SharedBody = DEFAULT_SHARED_BODY) => {
  const k = sharedKeyOf(s);
  if (k) return `공용(${SHARED_CLASSES[k]}) → ${BODY_TYPES[shared[k]]}`;
  return isBodyType(s) ? BODY_TYPES[s] : null;
};
/**
 * 차량에 옮겨 둘 차형(vehicle.model_body): 차종 표 줄이 전용 그림이면 그것, 공용(차급)이면 설정의 그 차급 그림.
 * 줄이 없거나 차형 칸이 비었으면 이름으로 짐작해 차급만 알면 그 차급 공용 그림, 모르면 '모를 때' 그림. 전용 차형으로 짐작되면 비워 두고 화면이 짐작을 쓴다
 */
export function modelBodyFor(rowBody: string | null | undefined, name: string, words?: BodyWords, shared: SharedBody = DEFAULT_SHARED_BODY): BodyType | null {
  if (isBodyType(rowBody)) return rowBody;
  const k = sharedKeyOf(rowBody);
  if (k) return shared[k];
  const g = bodyGuess(name, words);
  if (!g) return shared.unknown;
  return g in SHARED_CLASSES ? shared[g as Exclude<SharedClass, "unknown">] : null;
}
/** 차종 표 한 줄이 모양이 다른 둘을 함께 가질 때: 차종 표 차형 → 이름으로 짐작해 이 차형이면 이름을 따름(엑센트 줄은 세단, 이름이 '엑센트 위트·5도어'면 해치백. 그랜저 GN7 줄이라도 이름이 '그랜저 HG·IG'면 그 세대. 아반떼 CN7 줄은 CN7, 이름이 '더 뉴 아반떼 CN7'이면 부분변경) */
const NAME_OVER_MODEL: Partial<Record<BodyType, BodyType[]>> = { accent_sedan: ["accent"], grandeur: ["grandeur_hg", "grandeur_ig"], grandeur_hg: ["grandeur_ig"], grandeur_ig: ["grandeur_hg"], k7_yg: ["k7_premier"], tivoli: ["suv"], avante_cn7: ["avante_cn7fl"], g70: ["g70_sb"], seltos: ["seltos_fl"], ioniq5: ["ioniq5_fl"] };
/** 차종 표 한 줄을 연식으로 나눔(대표 2026-12-28 카드 '연식으로 자동(2022까지 전기형)'): 쏘나타 DN8 줄은 하나라 2022년식까지는 전기형 그림, 2023년식부터 디 엣지 그림.
 *  아이오닉 5 줄은 2025년식부터 더 뉴 아이오닉 5 그림(대표 2026-12-29 카드 '2025년식부터') */
export const YEAR_SPLIT: Partial<Record<BodyType, { upTo?: number; from?: number; body: BodyType }>> = { sonata_dn8: { upTo: 2022, body: "sonata_dn8_early" }, ioniq5: { from: 2025, body: "ioniq5_fl" } };
export const bodyByYear = (b: BodyType | null, year: number | null | undefined): BodyType | null => {
  const y = b ? YEAR_SPLIT[b] : undefined;
  if (!y || year == null) return b;
  return (y.upTo != null && year <= y.upTo) || (y.from != null && year >= y.from) ? y.body : b;
};
/** 차량 기록 → 그릴 차형: 직접 고른 것, 없으면 이은 차종 표 줄의 차형(설정 › 차종, 대표 2026-12-21), 그래도 없으면 제조사·차종 이름으로 짐작, 모르면 세단 */
export const bodyOf = (v: { bodyType?: string | null; modelBody?: string | null; model?: string | null; maker?: string | null; year?: number | null } | null | undefined, words?: BodyWords): BodyType => {
  if (isBodyType(v?.bodyType)) return v.bodyType;
  const guess = bodyByYear(bodyGuess(bodyName(v), words), v?.year);
  if (isBodyType(v?.modelBody)) return guess && NAME_OVER_MODEL[v.modelBody]?.includes(guess) ? guess : (bodyByYear(v.modelBody, v?.year) ?? v.modelBody);
  return guess ?? "sedan";
};
/** 그림에 그리는 부착물(차량 수리 사양 키) */
export const ATTACH_OPTIONS = ["spoiler", "side_step", "roof_rack", "sunroof"];
/** 그림에 그리지 않는 부착물은 그림 위에 이름표로 알린다 */
export const ATTACH_LABEL: Record<string, string> = { spoiler: "스포일러", side_step: "사이드 스텝", roof_rack: "루프랙", sunroof: "선루프" };
/** 차 그림에 넘기는 차량 모양: 차형 + 부착물 */
export type CarLook = { body: BodyType; attach: string[]; /** 차 색(#RRGGBB, 차량 정보 색 값의 첫 색). 설정 repair.map_car_color 가 켜져 있으면 차체를 이 색으로 */ color?: string };
export const carOf = (v: { bodyType?: string | null; modelBody?: string | null; model?: string | null; maker?: string | null; options?: string[] | null; colorHex?: unknown } | null | undefined): CarLook => {
  const hex = Array.isArray(v?.colorHex) ? v.colorHex[0] : null;
  return {
    body: bodyOf(v),
    attach: (v?.options ?? []).filter((o) => ATTACH_OPTIONS.includes(o)),
    ...(typeof hex === "string" && /^#[0-9A-Fa-f]{6}$/.test(hex) ? { color: hex.toUpperCase() } : {}),
  };
};

/** 부위 구역 하나. d=경계(실루엣으로 잘림), box=3×3 칸을 나누는 사각형[x,y,w,h], clip=false 면 실루엣 밖으로 나오는 것(미러·바퀴), look=칠 모양(유리·램프·그릴) */
export type Shape = { part: string; d: string; box: [number, number, number, number]; clip?: boolean; look?: "glass" | "lamp" | "tail" | "grille"; /** 번호 기호 자리(면 좌표). 필러는 도어 선 위(대표 2026-12-03), 없으면 칸 가운데 */ pin?: [number, number]; /** 칸 가운데가 바퀴 위·부위 밖인 칸의 번호 자리(칸 번호 → [x,y], 대표 2026-12-04) */ anchor?: Record<string, [number, number]>; /** 탈부착 부품을 오려 낸 정확한 모양(앞·뒷모습 범퍼·그릴·램프·트렁크, car-art-cuts.ts) */ cut?: string };
export type ViewDef = { view: View; x: number; y: number; w: number; h: number; flip?: boolean; silhouette: string; shapes: Shape[]; art: ViewArt };

/** 차 그림(선화) 한 면: 면 좌표 안 위치 */
export type ViewArt = { img: string; x: number; y: number; w: number; h: number };

// 차형별 그림과 부위 구역은 car-art-data.ts(도면에서 자동 생성)에 있다.
const sideShapes = (shapes: Shape[], s: "l" | "r") => shapes.map((x) => (x.part.startsWith("s_") ? { ...x, part: `${s}_${x.part.slice(2)}` } : x));
/** 옆모습 + 필러(car-art-pillars.ts): 겹치는 부위는 필러만큼 뺀 모양으로, 칸 상자(box)는 그대로 */
const withPillars = (shapes: Shape[], body: BodyType): Shape[] => {
  const p = PILLAR_ART[body];
  if (!p) return shapes;
  return withAnchor([...shapes.map((x) => ({ ...x, ...(p.cut[x.part] ? { d: p.cut[x.part] } : {}), ...(p.box[x.part] ? { box: p.box[x.part] } : {}) })), ...p.shapes], p.anchor.side);
};
/** 번호 자리를 옮긴 칸(바퀴 위·부위 밖 칸은 칸 안 판금 면으로, car-art-pillars.ts anchor) */
const withAnchor = (shapes: Shape[], a: Record<string, Record<string, [number, number]>> | undefined): Shape[] => (a ? shapes.map((x) => (a[x.part] ? { ...x, anchor: a[x.part] } : x)) : shapes);
/** 오려 낸 부품 모양(car-art-cuts.ts) 붙이기 */
/** path 글의 숫자로 대략 상자(직선 경로만 — 오려 낸 모양은 M·L 뿐) */
export function pathBox(d: string): [number, number, number, number] {
  const n = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const xs = n.filter((_, i) => i % 2 === 0);
  const ys = n.filter((_, i) => i % 2 === 1);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}
/**
 * 범퍼는 오려 낸 실제 모양(그릴·램프 뺀 것)을 부위 구역·칸 상자로 쓴다(car-art-cut-zones.ts). 예전 구역은 범퍼 윗선부터 땅까지·차 폭 전체라
 * 칸 가운데(번호 자리)가 바퀴·견인 고리 위에 찍혔다(대표 2026-12-10 "왜 번호 붙는 위치, 영역과 부위의 영역이 다른가?")
 */
const withCut = (shapes: Shape[], c: Record<string, string> | undefined, z?: Record<string, CutZone>): Shape[] =>
  c
    ? shapes.map((x) => {
        const cut = c[x.part];
        if (!cut) return x;
        const zone = z?.[x.part];
        if (!zone) return { ...x, cut };
        const { anchor: _a, ...rest } = x;
        return { ...rest, cut, d: zone.d, box: zone.box, ...(zone.anchor ? { anchor: zone.anchor } : {}) };
      })
    : shapes;

/** 전체 그림 960×440 안의 다섯 면 위치. 안쪽 골격까지 그리면 높이 MAP_H_FRAME */
export const MAP_W = 960;
export const MAP_H = 440;
export const MAP_H_FRAME = 684;
/** 차형마다 없는 골격: 패키지 트레이는 세단·쿠페(엑센트 세단·그랜저·아반떼 포함)만, 트렁크 플로어는 화물·픽업에 없음(적재함 바닥) */
const frameHas = (body: BodyType, part: string) => (part === "package_tray" ? body === "sedan" || body === "accent_sedan" || body === "grandeur" || body === "grandeur_hg" || body === "grandeur_ig" || body === "sonata_lf" || body === "k7_yg" || body === "k7_premier" || body === "k8" || body === "model3" || body === "sonata_dn8" || body === "sonata_dn8_early" || body === "g80_dh" || body === "k5_dl3" || body === "k5_jf" || body === "bmw5_g30" || body === "avante_md" || body === "sm6" || body === "g70" || body === "avante_cn7" || body === "avante_cn7fl" || body === "coupe" : part === "trunk_floor" ? body !== "truck" && body !== "pickup" : true);
/** 차형별 그림(픽업은 따로 만든 파일) */
/** 쿠페 위 모습: 원본 도면에 없어 세단 위 모습을 쓰고, 뒷도어 칸을 앞도어에 합친다(도어가 하나) */
function coupeTop(top: ArtView): ArtView {
  const merged = top.shapes
    .filter((x) => !/^[lr]_r_door$/.test(x.part))
    .map((x) => {
      const rd = /^([lr])_f_door$/.exec(x.part) && top.shapes.find((y) => y.part === `${x.part[0]}_r_door`);
      if (!rd) return x;
      const [ax, ay, aw, ah] = x.box;
      const [bx, by, bw, bh] = rd.box;
      const x0 = Math.min(ax, bx), y0 = Math.min(ay, by), x1 = Math.max(ax + aw, bx + bw), y1 = Math.max(ay + ah, by + bh);
      return { ...x, d: `${x.d} ${rd.d}`, box: [x0, y0, x1 - x0, y1 - y0] as [number, number, number, number] };
    });
  return { ...top, shapes: merged };
}
const ART: Record<BodyType, ArtBody> = { ...CAR_ART, pickup: PICKUP_ART, coupe: { ...COUPE_ART, top: coupeTop(CAR_ART.sedan.top) }, hatch3: HATCH3_ART, jeep: JEEP_ART, minivan: MINIVAN_ART, accent: ACCENT_ART, accent_sedan: ACCENT_SEDAN_ART, grandeur: GRANDEUR_ART, grandeur_hg: GRANDEUR_HG_ART, grandeur_ig: GRANDEUR_IG_ART, sonata_lf: SONATA_LF_ART, k7_yg: K7_YG_ART, k7_premier: K7_PREMIER_ART, casper: CASPER_ART, tivoli: TIVOLI_ART, trax_crossover: TRAX_CROSSOVER_ART, trax: TRAX_ART, seltos: SELTOS_ART, seltos_fl: SELTOS_FL_ART, k8: K8_ART, tucson_nx4: TUCSON_NX4_ART, sorento_mq4: SORENTO_MQ4_ART, model3: MODEL3_ART, sportage_nq5: SPORTAGE_NQ5_ART, sonata_dn8: SONATA_DN8_ART, sonata_dn8_early: SONATA_DN8_EARLY_ART, kona_sx2: KONA_SX2_ART, kona_os: KONA_OS_ART, g80_dh: G80_DH_ART, k5_dl3: K5_DL3_ART, k5_jf: K5_JF_ART, ioniq5: IONIQ5_ART, ioniq5_fl: IONIQ5_FL_ART, morning_ja: MORNING_JA_ART, spark_m300: SPARK_M300_ART, bmw5_g30: BMW5_G30_ART, avante_md: AVANTE_MD_ART, sm6: SM6_ART, g70: G70_ART, g70_sb: G70_SB_ART, korando_c300: KORANDO_C300_ART, gv70: GV70_ART, venue: VENUE_ART, gv80: GV80_ART, avante_cn7: AVANTE_CN7_ART, avante_cn7fl: AVANTE_CN7FL_ART, santafe_cm: SANTAFE_CM_ART, santafe_tm: SANTAFE_TM_ART, santafe_mx5: SANTAFE_MX5_ART, santafe_dm: SANTAFE_DM_ART, palisade: PALISADE_ART, ray: RAY_ART };
const defsCache = new Map<BodyType, ViewDef[]>();
export function viewDefsOf(body: BodyType = "sedan"): ViewDef[] {
  const hit = defsCache.get(body);
  if (hit) return hit;
  const b0 = ART[body];
  const b = { ...b0, side: { ...b0.side, shapes: withPillars(b0.side.shapes, body) } };
  const art = (a: ArtView): ViewArt => ({ img: a.img, x: a.x, y: a.y, w: a.w, h: a.h });
  // 전체 그림 배치(대표 2026-12-01 '공간 낭비'): 위 줄에 오른쪽 옆·왼쪽 옆, 아래 줄에 앞모습·위에서 본 모습·뒷모습.
  // 예전 십자 배치(높이 620)는 네 귀퉁이가 비어 세로로 길었다. 표시는 부위·면·칸으로 저장하므로 배치를 바꿔도 기록은 그대로다
  const defs: ViewDef[] = [
    { view: "right", x: 4, y: 30, w: 470, h: 170, flip: true, silhouette: b.side.sil, shapes: sideShapes(b.side.shapes, "r"), art: art(b.side) },
    { view: "left", x: 486, y: 30, w: 470, h: 170, silhouette: b.side.sil, shapes: sideShapes(b.side.shapes, "l"), art: art(b.side) },
    { view: "front", x: 14, y: 248, w: 200, h: 170, silhouette: b.front.sil, shapes: withCut(withAnchor(b.front.shapes, PILLAR_ART[body]?.anchor["front"]), CAR_CUTS[body]?.front, CUT_ZONES[body]?.front), art: art(b.front) },
    { view: "top", x: 245, y: 232, w: 470, h: 200, silhouette: b.top.sil, shapes: withAnchor(b.top.shapes, PILLAR_ART[body]?.anchor["top"]), art: art(b.top) },
    { view: "rear", x: 746, y: 248, w: 200, h: 170, silhouette: b.rear.sil, shapes: withCut(withAnchor(b.rear.shapes, PILLAR_ART[body]?.anchor["rear"]), CAR_CUTS[body]?.rear, CUT_ZONES[body]?.rear), art: art(b.rear) },
    // 안쪽 골격: 겉 그림 아래 줄(전체 보기에서는 표시가 있을 때만 그린다, car-map.tsx)
    { view: "frame", x: 245, y: 472, w: 470, h: 200, silhouette: FRAME_SIL, shapes: FRAME_SHAPES.filter((x) => frameHas(body, x.part)), art: frameArt(body === "sedan" || body === "accent_sedan" || body === "grandeur" || body === "grandeur_hg" || body === "grandeur_ig" || body === "sonata_lf" || body === "k7_yg" || body === "k7_premier" || body === "k8" || body === "model3" || body === "sonata_dn8" || body === "sonata_dn8_early" || body === "g80_dh" || body === "k5_dl3" || body === "k5_jf" || body === "bmw5_g30" || body === "avante_md" || body === "sm6" || body === "g70" || body === "avante_cn7" || body === "avante_cn7fl" || body === "coupe" ? "sedan" : body === "truck" || body === "pickup" ? "cargo" : "other") },
  ];
  defsCache.set(body, defs);
  return defs;
}
/** 세단 그림(예전 이름) */
export const VIEW_DEFS: ViewDef[] = viewDefsOf("sedan");
export const viewDef = (v: View, body: BodyType = "sedan") => viewDefsOf(body).find((d) => d.view === v)!;

/** 이 차형 그림에 나오는 부위(목록 고르기용) */
export const partsOf = (body: BodyType = "sedan") => BODY_PARTS.filter((p) => viewDefsOf(body).some((v) => v.shapes.some((s) => s.part === p.id)));

/** 부위가 나오는 면(처음 것이 대표 면). 차형을 안 주면 어느 차형에든 나오는 면(저장 값 검사용) */
export function viewsOf(part: string, body?: BodyType): View[] {
  // 범퍼는 위에서 본 모습에서는 가는 띠라 알아보기 어렵다 → 앞범퍼는 앞모습, 뒷범퍼는 뒷모습이 대표 면(대표 2026-12-10 "앞범퍼, 뒷범퍼인데?")
  const order: View[] =
    part === "f_bumper" ? ["front", "top", "rear", "left", "right", "frame"]
    : part === "r_bumper" ? ["rear", "top", "front", "left", "right", "frame"]
    : part.startsWith("l_") ? ["left", "top", "front", "rear", "frame"]
    : part.startsWith("r_") ? ["right", "top", "front", "rear", "frame"]
    : ["top", "front", "rear", "left", "right", "frame"];
  const bodies = body ? [body] : (Object.keys(ART) as BodyType[]);
  return order.filter((v) => bodies.some((b) => viewDef(v, b).shapes.some((s) => s.part === part)));
}
/**
 * 그림에 번호를 올릴 면. 면이 없는 기록(견적 '새 번호로 더하기'로 부위만 고른 줄 등)은 그 부위가 처음 보이는 면에 올린다
 * (대표 2026-12-03 "12번 운전석 A필러가 차 그림에 안 나온다"). 저장 값은 그대로 두고 표시만 정한다
 */
export function shownView(part: string, view: string | null | undefined): View | null {
  if (view && isView(view)) return view;
  return viewsOf(part)[0] ?? null;
}
/** 부위 모양. 차형을 안 주면 세단부터 찾아 처음 나오는 것 */
export function shapeOf(view: View, part: string, body?: BodyType): Shape | null {
  const bodies = body ? [body] : (Object.keys(ART) as BodyType[]);
  for (const b of bodies) {
    const s = viewDef(view, b).shapes.find((x) => x.part === part);
    if (s) return s;
  }
  return null;
}

// ── 3×3 칸 ───────────────────────────────────────────
/** 칸 번호 0~8: 줄(위→아래) × 열(그림 왼쪽→오른쪽). 면마다 줄·열 이름이 다르다 */
const AXES: Record<View, { rows: [string, string, string]; cols: [string, string, string] }> = {
  left: { rows: ["위", "가운데", "아래"], cols: ["앞", "가운데", "뒤"] },
  right: { rows: ["위", "가운데", "아래"], cols: ["앞", "가운데", "뒤"] },
  top: { rows: ["조수석 쪽", "가운데", "운전석 쪽"], cols: ["앞", "가운데", "뒤"] },
  front: { rows: ["위", "가운데", "아래"], cols: ["조수석 쪽", "가운데", "운전석 쪽"] },
  rear: { rows: ["위", "가운데", "아래"], cols: ["운전석 쪽", "가운데", "조수석 쪽"] },
  frame: { rows: ["조수석 쪽", "가운데", "운전석 쪽"], cols: ["앞", "가운데", "뒤"] },
};
export const CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
/**
 * 좌우가 없는 부위(범퍼·후드 등)를 '조수석 앞 범퍼'처럼 적었을 때 그쪽 칸(가운데 줄·열). 그 면에 좌우 축이 없으면 정가운데.
 * 앞모습은 그림 왼쪽이 조수석, 뒷모습은 그림 왼쪽이 운전석, 위에서 본 모습은 위 줄이 조수석
 */
export function sideCell(view: View, side: "l" | "r" | null | undefined): number {
  if (!side) return 4;
  const w = side === "l" ? "운전석 쪽" : "조수석 쪽";
  const c = AXES[view].cols.indexOf(w);
  if (c >= 0) return 3 + c;
  const r = AXES[view].rows.indexOf(w);
  return r >= 0 ? r * 3 + 1 : 4;
}
export function cellLabel(view: View, cell: number): string {
  const r = AXES[view].rows[Math.floor(cell / 3)];
  const c = AXES[view].cols[cell % 3];
  if (r === "가운데" && c === "가운데") return "정가운데";
  return `${r} ${c}`;
}
/** 고른 칸이 모두 한쪽(운전석 쪽·조수석 쪽)이면 그 말, 아니면 null. 칸 이름을 감출 때 쪽만 부위 앞에 붙인다(대표 2026-12-10) */
export function sideOfCells(view: View | null | undefined, cells: number[]): string | null {
  if (!view || !cells.length || cells.length >= 9) return null;
  const a = AXES[view];
  const words = new Set(cells.map((c) => (a.cols.includes("운전석 쪽") ? a.cols[c % 3] : a.rows.includes("운전석 쪽") ? a.rows[Math.floor(c / 3)] : "")));
  const [w] = [...words];
  return words.size === 1 && (w === "운전석 쪽" || w === "조수석 쪽") ? w : null;
}
/** 고른 칸 이름. 없거나 다 고르면 '전체' */
export function cellsLabel(view: View | null | undefined, cells: number[]): string {
  if (!view || !cells.length || cells.length >= 9) return "전체";
  return cells.map((c) => cellLabel(view, c)).join("·");
}
/** 면 좌표(뒤집기 전) → 칸 */
export function cellAt(box: [number, number, number, number], x: number, y: number): number {
  const [bx, by, bw, bh] = box;
  const col = Math.min(2, Math.max(0, Math.floor(((x - bx) / bw) * 3)));
  const row = Math.min(2, Math.max(0, Math.floor(((y - by) / bh) * 3)));
  return row * 3 + col;
}
/** 칸의 번호 기호 자리(면 좌표): 필러는 정해 둔 자리, 바퀴 위·부위 밖 칸은 옮긴 자리, 나머지는 칸 가운데 */
export function cellPoint(s: Shape, cell: number): [number, number] {
  if (s.pin) return s.pin;
  const a = s.anchor?.[String(cell)];
  if (a) return a;
  const r = cellRect(s.box, cell);
  return [r.x + r.w / 2, r.y + r.h / 2];
}
export const cellRect = (box: [number, number, number, number], cell: number) => {
  const [bx, by, bw, bh] = box;
  return { x: bx + (bw * (cell % 3)) / 3, y: by + (bh * Math.floor(cell / 3)) / 3, w: bw / 3, h: bh / 3 };
};
export function cleanCells(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 8))].sort((a, b) => a - b);
}
/** "2,5,8" → [2,5,8] */
export const parseCells = (s: string) => cleanCells(s.split(/[^\d]+/).filter(Boolean));

// ── 예전 도면(위에서 본 네모 21칸, 가로 200 × 세로 400, 앞이 위) ─────
const LEGACY: { id: string; x: number; y: number; w: number; h: number }[] = [
  { id: "f_bumper", x: 40, y: 8, w: 120, h: 22 },
  { id: "hood", x: 48, y: 32, w: 104, h: 70 },
  { id: "windshield", x: 52, y: 104, w: 96, h: 30 },
  { id: "roof", x: 54, y: 136, w: 92, h: 120 },
  { id: "rear_glass", x: 52, y: 258, w: 96, h: 28 },
  { id: "trunk", x: 48, y: 288, w: 104, h: 64 },
  { id: "r_bumper", x: 40, y: 354, w: 120, h: 22 },
  { id: "l_f_fender", x: 22, y: 34, w: 24, h: 74 },
  { id: "l_f_door", x: 22, y: 110, w: 30, h: 82 },
  { id: "l_r_door", x: 22, y: 194, w: 30, h: 76 },
  { id: "l_quarter", x: 22, y: 272, w: 24, h: 78 },
  { id: "r_f_fender", x: 154, y: 34, w: 24, h: 74 },
  { id: "r_f_door", x: 148, y: 110, w: 30, h: 82 },
  { id: "r_r_door", x: 148, y: 194, w: 30, h: 76 },
  { id: "r_quarter", x: 154, y: 272, w: 24, h: 78 },
  { id: "l_mirror", x: 4, y: 108, w: 16, h: 14 },
  { id: "r_mirror", x: 180, y: 108, w: 16, h: 14 },
  { id: "l_f_wheel", x: 6, y: 52, w: 14, h: 40 },
  { id: "r_f_wheel", x: 180, y: 52, w: 14, h: 40 },
  { id: "l_r_wheel", x: 6, y: 290, w: 14, h: 40 },
  { id: "r_r_wheel", x: 180, y: 290, w: 14, h: 40 },
];
/** 예전 도면 좌표 → 부위·면·칸. 앞뒤(세로)는 열, 좌우(가로)는 위에서 본 모습의 줄로 옮긴다 */
export function fromLegacy(x: number, y: number): { part: string; view: View; cell: number } | null {
  const hit = LEGACY.find((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
  if (!hit) return null;
  const col = Math.min(2, Math.floor(((y - hit.y) / hit.h) * 3));
  const view = viewsOf(hit.id)[0];
  const xcol = Math.min(2, Math.floor(((x - hit.x) / hit.w) * 3));
  // 범퍼(앞·뒷모습이 대표 면): 높이를 알 수 없어 가운데 줄, 예전 그림 왼쪽(운전석)을 앞모습은 오른쪽 열·뒷모습은 왼쪽 열로
  if (view === "front" || view === "rear") return { part: hit.id, view, cell: 3 + (view === "front" ? 2 - xcol : xcol) };
  // 옆모습은 높이를 알 수 없어 가운데 줄, 위에서 본 모습은 그림 왼쪽(차 왼쪽)을 아래 줄로
  const row = view === "top" ? 2 - xcol : 1;
  return { part: hit.id, view, cell: row * 3 + col };
}
