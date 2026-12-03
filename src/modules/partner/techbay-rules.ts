// 테크베이 요청 문구를 읽는 기본 규칙(앱에 들어 있는 것)을 사람이 읽는 표로.
// 대표 요청(2026-12-03): 설정 › 테크베이 › '기억한 말' 탭에 기본 규칙을 보여 달라. 읽기 전용, 기억한 말과 따로.
// 표는 실제로 읽는 데 쓰는 낱말표(METHOD_WORDS·SUB_WORDS·PART_WORDS·SIDE_WORDS·FR_WORDS·KIND_WORDS)에서 만든다(어긋나지 않게).
import {
  FR_WORDS,
  KIND_WORDS,
  PART_WORDS,
  plainWords,
  SIDE_WORDS,
  ZONE_KIND_LABEL,
} from "@/modules/repair/damage-text";
import {
  METHOD_WORDS,
  NOT_OURS,
  REQ_METHOD_LABEL,
  SUB_HOME,
  SUB_WORDS,
} from "./techbay-items";

export type RuleRow = { words: string[]; means: string };
export type RuleGroup = { title: string; note?: string; rows: RuleRow[] };

/** 낱말표의 부위 묶음 이름(좌우·앞뒤는 문장에서 읽는다) */
const GROUP_LABEL: Record<string, string> = {
  bed_gate: "적재함 뒷문",
  bed_floor: "적재함 바닥",
  bed: "적재함 옆판",
  trunk: "트렁크·백도어",
  windshield: "앞유리",
  rear_glass: "뒷유리",
  headlamp: "헤드램프",
  taillamp: "테일램프",
  mirror: "사이드미러",
  sill: "사이드실",
  quarter: "쿼터패널",
  fender: "펜더",
  door: "도어",
  bumper: "범퍼",
  hood: "후드",
  roof: "루프",
  grille: "그릴",
  wheel: "휠",
};
const ZONE_ORDER = ["C", "R", "W", "D", "S"] as const;

export function techbayBaseRules(): RuleGroup[] {
  const methodMeans = (m: (typeof METHOD_WORDS)[number][0]) =>
    NOT_OURS.includes(m)
      ? `${REQ_METHOD_LABEL[m]}: 우리가 하지 않는 작업이라 확인을 묻습니다`
      : m === "paint"
        ? "도장만(판금 공임 없음)"
        : m === "partial"
          ? "판금·도장"
          : REQ_METHOD_LABEL[m];
  return [
    {
      title: "문장 읽는 순서",
      note: "테크베이 요청 줄은 '[위치] 부위 [작은 부품] 손상 - 요청 방법' 모양으로 읽습니다.",
      rows: [
        {
          words: ["' - ' 뒤"],
          means: "요청 방법(예: '- 재조립', '- 부분 도색')",
        },
        {
          words: ["쉼표", "/", ";", "및", "그리고", "&", "+"],
          means:
            "한 줄 안에서 부위를 나눔(앞 조각의 좌우는 뒤로 이어짐: '좌측 앞도어, 뒷도어')",
        },
        { words: ["앞,뒤", "앞/뒤", "전·후"], means: "앞뒤 둘 다" },
        {
          words: ["[기능 정비] 줄"],
          means: "차체 작업이 아니라 처음에는 기타 요구로 둠",
        },
      ],
    },
    {
      title: "요청 방법",
      note: "위에서부터 먼저 맞는 것을 씁니다. 교환이 판금보다, 판금이 도색보다 먼저입니다.",
      rows: METHOD_WORDS.map(([m, w]) => ({
        words: plainWords(w),
        means: methodMeans(m),
      })),
    },
    {
      title: "도장 범위·함께 하는 일",
      rows: [
        {
          words: ["부분", "스팟", "일부"],
          means: "부분 도색(판 단가의 절반). 이 말이 없으면 한판 도색",
        },
        {
          words: ["(도색)", "(도장)"],
          means:
            "괄호 속 도색은 그 부품도 한판 도장('뒤 범퍼 상단(도색) 유격 - 재조립' → 탈부착 + 한판 도장)",
        },
        {
          words: ["도색·도장 + 재조립", "탈부착", "유격"],
          means: "도장에 탈부착이 함께 붙음",
        },
        {
          words: ["내부", "안쪽", "내판", "안쪽면"],
          means: "내판(안쪽 면) 작업",
        },
      ],
    },
    {
      title: "좌우·앞뒤",
      note: "'운'·'조'는 운전석·조수석 줄임말로, 바로 뒤에 앞·뒤·측·부위 이름이 이어질 때만 읽습니다.",
      rows: [
        { words: [...plainWords(SIDE_WORDS.l), "운"], means: "왼쪽(운전석)" },
        { words: [...plainWords(SIDE_WORDS.r), "조"], means: "오른쪽(조수석)" },
        { words: plainWords(SIDE_WORDS.both), means: "양쪽" },
        { words: plainWords(FR_WORDS.f), means: "앞" },
        { words: plainWords(FR_WORDS.r), means: "뒤" },
        { words: plainWords(FR_WORDS.both), means: "앞뒤 둘 다" },
      ],
    },
    {
      title: "부위 이름",
      note: "위에서부터 먼저 맞습니다(예: '적재함뒷문'이 '뒷문'보다 먼저). 괄호 속 말('뒤펜더(쿼터)')은 걷어 내고 읽습니다.",
      rows: PART_WORDS.map((p) => ({
        words: p.words,
        means: GROUP_LABEL[p.part] ?? p.part,
      })),
    },
    {
      title: "작은 부품",
      note: "큰 판에 붙은 작은 부품은 그 부품 공임으로 잡습니다. 부위 이름 없이 부품만 적으면 붙는 큰 부위로 읽습니다.",
      rows: SUB_WORDS.map(([re, name]) => ({
        words: plainWords(re.source),
        means: SUB_HOME[name]
          ? `${name} (부위 없으면 ${SUB_HOME[name]})`
          : name,
      })),
    },
    {
      title: "손상 종류",
      note: "손상 낱말이 없으면 판금 요청은 찌그러짐, 도색만이면 긁힘으로 둡니다. 바퀴의 긁힘은 휠 긁힘입니다.",
      rows: ZONE_ORDER.map((k) => ({
        words: plainWords(KIND_WORDS[k]),
        means: ZONE_KIND_LABEL[k],
      })),
    },
  ];
}
