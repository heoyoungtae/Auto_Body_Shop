// 테크베이 요청 문구를 읽는 기본 규칙을 사람이 읽는 표로(설정 › 테크베이 › 기억한 말 탭).
// 대표 요청(2026-12-03): 기본 규칙을 보여 주고, 낱말을 더하고 빼며, 원래대로 되돌릴 수 있게.
// 표는 실제로 읽는 낱말표(techbay-rule-set RULE_ROWS)와 고친 것(RuleOverrides)에서 만든다(어긋나지 않게).
import { plainWords, ZONE_KIND_LABEL } from "@/modules/repair/damage-text";
import { NOT_OURS, REQ_METHOD_LABEL } from "./techbay-items";
import { customSubs, METHOD_WORDS, RULE_ROWS, rowWords, type RuleOverrides, SUB_HOME, SUB_HOME_CHOICES } from "./techbay-rule-set";
import { josa } from "@/modules/platform/josa";

export type RuleRow = {
  /** 고칠 수 있는 줄이면 저장 이름 */
  key?: string;
  /** 지금 쓰는 낱말(기본에서 뺀 것 빼고, 더한 것 포함) */
  words: string[];
  means: string;
  /** 앱에 들어 있는 낱말 */
  defaults?: string[];
  added?: string[];
  removed?: string[];
  /** 설정에서 직접 더한 작은 부품(빼기 = 이 줄 지우기) */
  custom?: boolean;
};
export type RuleGroup = { title: string; note?: string; rows: RuleRow[] };

const GROUP_LABEL: Record<string, string> = {
  bed_gate: "적재함 뒷문",
  bed_floor: "적재함 바닥",
  bed: "적재함 옆판",
  trunk: "트렁크·테일게이트",
  windshield: "앞유리",
  rear_glass: "뒷유리",
  headlamp: "헤드램프",
  taillamp: "리어램프",
  mirror: "사이드미러",
  sill: "사이드실",
  quarter: "뒤펜더(쿼터)",
  a_pillar: "A필러",
  b_pillar: "B필러",
  c_pillar: "C필러",
  d_pillar: "D필러",
  pillar: "필러(A·B·C·D를 적지 않으면 어느 것인지 묻습니다)",
  fender: "펜더",
  door: "도어",
  bumper: "범퍼",
  f_bumper: "앞범퍼(전면 하단 그릴은 앞범퍼의 일부)",
  hood: "후드",
  roof: "루프",
  grille: "그릴",
  wheel: "휠",
  // 안쪽 골격(2026-12-10)
  radiator_support: "라디에이터 서포트",
  front_panel: "프런트 패널",
  cross_member: "크로스 멤버",
  inside: "인사이드 패널(에이프런)",
  member: "사이드 멤버(앞·뒤를 적지 않으면 묻습니다)",
  wheelhouse: "휠하우스(안쪽 골격, 앞·뒤를 적지 않으면 묻습니다)",
  dash_panel: "대시 패널",
  floor_panel: "플로어 패널",
  trunk_floor: "트렁크 플로어",
  rear_panel: "리어 패널",
  package_tray: "패키지 트레이",
};
const SIDE_MEANS: Record<string, string> = { "side:l": "왼쪽(운전석)", "side:r": "오른쪽(조수석)", "side:both": "양쪽", "fr:f": "앞", "fr:r": "뒤", "fr:both": "앞뒤 둘 다", "pos:all": "모든 자리: 부위 앞에 오고 좌우·앞뒤가 없으면 좌우 양쪽·앞뒤 둘 다('전체 휠하우스 가니쉬' → 네 곳). 부위 뒤('본넷 전체')는 한 판 전체" };

function meansOf(key: string): string {
  const [kind, id] = key.split(":");
  if (kind === "method") {
    const m = METHOD_WORDS[Number(id)][0];
    return NOT_OURS.includes(m) ? `${REQ_METHOD_LABEL[m]}: 우리가 하지 않는 작업이라 확인을 묻습니다` : m === "paint" ? "도장만(판금 공임 없음)" : m === "partial" ? "판금·도장" : m === "sheet" ? "판금만(도장 없이): 판금 줄만, 공정 칸도 판금만" : REQ_METHOD_LABEL[m];
  }
  if (key === "scope:part") return "부분 도색(판 단가의 절반). 이 말이 없으면 한판 도색";
  if (key === "scope:inner") return "내판(안쪽 면) 작업";
  if (key === "lamp:bracket") return "램프 받침(브래킷): 헤드램프·리어램프 줄에서만. 램프를 떼고 받침을 판금";
  if (kind === "side" || kind === "fr" || kind === "pos") return SIDE_MEANS[key];
  if (kind === "part") return GROUP_LABEL[id] ?? id;
  if (kind === "sub") return SUB_HOME[id] ? `${id} (부위 없으면 ${SUB_HOME[id]})` : id;
  if (kind === "kind") return ZONE_KIND_LABEL[id as keyof typeof ZONE_KIND_LABEL];
  return key;
}

const NOTES: Record<string, string> = {
  "요청 방법": "위에서부터 먼저 맞는 것을 씁니다. 교환이 판금보다, 판금이 도색보다 먼저입니다. '도색 없이'처럼 도장하지 말라는 말은 판금만으로 먼저 읽습니다.",
  "좌우·앞뒤": "'운'·'조'는 운전석·조수석 줄임말로, 바로 뒤에 앞·뒤·측·부위 이름이 이어질 때만 읽습니다.",
  "부위 이름": "위에서부터 먼저 맞습니다(예: '적재함뒷문'이 '뒷문'보다 먼저). 괄호 속 말('뒤펜더(쿼터)')은 걷어 내고 읽습니다.",
  "작은 부품": "큰 판에 붙은 작은 부품은 그 부품 공임으로 잡습니다. 부위 이름 없이 부품만 적으면 붙는 큰 부위로 읽습니다.",
  "손상 종류": "손상 낱말이 없으면 판금 요청은 찌그러짐, 도색만이면 긁힘으로 둡니다. 바퀴의 긁힘은 휠 긁힘입니다.",
};

export function techbayBaseRules(ov: RuleOverrides = {}): RuleGroup[] {
  const groups: RuleGroup[] = [
    {
      title: "문장 읽는 순서",
      note: "테크베이 요청 줄은 '[위치] 부위 [작은 부품] 손상 - 요청 방법' 모양으로 읽습니다. 이 묶음은 고칠 수 없습니다.",
      rows: [
        { words: ["' - ' 뒤"], means: "요청 방법(예: '- 재조립', '- 부분 도색')" },
        { words: ["쉼표", "/", ";", "및", "그리고", "&", "+"], means: "한 줄 안에서 부위를 나눔(앞 조각의 좌우는 뒤로 이어짐: '좌측 앞도어, 뒷도어')" },
        { words: ["앞,뒤", "앞/뒤", "전·후"], means: "앞뒤 둘 다" },
        { words: ["[기능 정비] 줄"], means: "차체 작업이 아니라 처음에는 기타 요구로 둠" },
      ],
    },
  ];
  for (const def of RULE_ROWS) {
    let g = groups.find((x) => x.title === def.group);
    if (!g) {
      g = { title: def.group, note: NOTES[def.group], rows: [] };
      groups.push(g);
    }
    const r = rowWords(def.defaults, ov[def.key]);
    g.rows.push({ key: def.key, words: [...r.keptPlain, ...r.added], means: meansOf(def.key), defaults: def.defaults ? def.defaults.split("|").map((p) => plainWords(p)[0] ?? p) : [], added: r.added, removed: r.removed });
  }
  // 직접 더한 작은 부품(대표 2026-12-21 '번호판 가드 고정핀'): 기본 작은 부품보다 먼저 읽는다
  const sub = groups.find((x) => x.title === "작은 부품");
  for (const c of customSubs(ov).reverse()) {
    const home = SUB_HOME_CHOICES.find(([w]) => w === c.home)?.[1];
    sub?.rows.unshift({ key: `sub:${c.name}`, words: c.words, means: `${c.name} (직접 더함${home ? `, 부위 없으면 ${home}` : ""})`, defaults: [], added: c.words.slice(1), custom: true });
  }
  const scope = groups.find((x) => x.title === "도장 범위·함께 하는 일");
  scope?.rows.push(
    { words: ["(도색)", "(도장)"], means: "괄호 속 도색은 그 부품도 한판 도장('뒤 범퍼 상단(도색) 유격 - 재조립' → 탈부착 + 한판 도장)" },
    { words: ["도색·도장 + 재조립", "탈부착", "유격"], means: "도장에 탈부착이 함께 붙음" },
  );
  return groups;
}

/** 같은 낱말이 같은 묶음의 두 줄에 있으면 경고(먼저 있는 줄이 이긴다) */
export function ruleClashes(ov: RuleOverrides): string[] {
  const base = new Set(Object.keys(ov).length ? rawClashes({}) : []);
  return rawClashes(ov).filter((x) => !base.has(x));
}
function rawClashes(ov: RuleOverrides): string[] {
  const out: string[] = [];
  for (const g of techbayBaseRules(ov)) {
    const seen = new Map<string, string>();
    for (const r of g.rows) {
      if (!r.key) continue;
      for (const w of r.words) {
        const at = seen.get(w);
        if (at && at !== r.means) out.push(`'${w}'${josa(w, "이")} ${g.title}의 '${at}'${josa(at, "과")} '${r.means}' 두 줄에 있습니다. 위 줄('${at}')로 읽습니다`);
        else seen.set(w, r.means);
      }
    }
  }
  return [...new Set(out)];
}
