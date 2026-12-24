// 앱 글 속 법령 근거('근로기준법 제53조', '소득세법 시행령 제17조의2', '기간제법 제4조', '같은 법 시행령 제27조의2')를 찾는다(대표 2026-12-23
// "법령에 따른 근거는 법령이 업데이트 되면 자동으로 갱신되어야 한다").
// 찾은 근거는 설정 › 법령 근거에 모이고, 법령이 바뀌면 그 조문을 새로 받아 보인다. 순수 함수만 두어 서버·브라우저·시험이 함께 쓴다.

/** 줄임말 → 법제처 정식 법령명 */
export const LAW_ALIAS: Record<string, string> = {
  기간제법: "기간제 및 단시간근로자 보호 등에 관한 법률",
  퇴직급여법: "근로자퇴직급여 보장법",
  조특법: "조세특례제한법",
  보험료징수법: "고용보험 및 산업재해보상보험의 보험료징수 등에 관한 법률",
  정보통신망법: "정보통신망 이용촉진 및 정보보호 등에 관한 법률",
  채용절차법: "채용절차의 공정화에 관한 법률",
  개인정보보호법: "개인정보 보호법",
  남녀고용평등법: "남녀고용평등과 일ㆍ가정 양립 지원에 관한 법률",
  외국인고용법: "외국인근로자의 고용 등에 관한 법률",
  산재보험법: "산업재해보상보험법",
  산안법: "산업안전보건법",
  전자문서법: "전자문서 및 전자거래 기본법",
  부정경쟁방지법: "부정경쟁방지 및 영업비밀보호에 관한 법률",
  자동차손해배상보장법: "자동차손해배상 보장법",
  화관법: "화학물질관리법",
  // 법제처 조문 속 줄임 이름(기간제법 제4조 「고령자고용촉진법」, 2026-12-24 못 찾은 이름)
  고령자고용촉진법: "고용상 연령차별금지 및 고령자고용촉진에 관한 법률",
};

/** 법령이 아닌데 '…법'으로 끝나는 말(근거로 세지 않음) */
const NOT_LAW = new Set(["같은법", "이법", "동법", "방법", "문법", "헌법상", "계산법", "작성법", "사용법", "읽는법"]);

export type Citation = {
  /** 법제처 정식 법령명(시행령·시행규칙 포함) */
  law: string;
  /** 조 번호: "53", "162의3" */
  jo: string;
  /** 글 속 위치·길이(이 글자만 누를 수 있게) */
  at: number;
  len: number;
};

/** 법령명 비교용(띄어쓰기·가운뎃점 차이 무시) */
export const lawKeyOf = (s: string) => s.replace(/[\s·ㆍ]/g, "");

/** '근로기준법'·'기간제법 시행령' → 정식 이름 */
export function officialName(base: string, sub?: string) {
  const b = base.replace(/\s+/g, " ").trim();
  const full = LAW_ALIAS[b.replace(/\s/g, "")] ?? b;
  return sub ? `${full} ${sub}` : full;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ㆍ/g, "[ㆍ·]").replace(/ /g, "\\s?");
/** 띄어쓰기가 든 긴 정식 이름(먼저 맞춘다) */
const LONG_NAMES = [...new Set(Object.values(LAW_ALIAS))].filter((n) => n.includes(" ")).sort((a, b) => b.length - a.length);
// 법령명: 긴 정식 이름이거나, 한글(·)로 된 한 낱말이 '법'·'법률'로 끝남. 앞 글자가 숫자·한글이면 낱말 중간이라 안 봄('제36조·퇴직급여법'의 '조')
const LAW_RE = new RegExp(`(?<![\\d가-힣])(${LONG_NAMES.map(esc).join("|")}|[가-힣][가-힣ㆍ·]*(?:법률|법))(?:\\s?(시행령|시행규칙))?`, "g");
/** 법령이 아닌 규칙·표준서(이 뒤 '제N조'는 앞 법령의 조가 아님) */
const STOP_RE = /(?<![\d가-힣])(?!시행규칙)[가-힣]*(?:규칙|규정|표준서|약관|정관)(?=\s?제\s?\d+조)/g;
const JO_RE = /제\s?(\d+)조(?:의\s?(\d+))?/g;
const SUB_ONLY_RE = /(?:같은\s?법\s?|동법\s?)?(시행령|시행규칙)\s?(?=제\s?\d+조)/g;

/** 글에서 법령 근거를 모두 찾는다. 법 이름 없이 '제N조'만 이어지면 바로 앞 법령의 조로 본다(같은 문장 안, 50자 안) */
export function findCitations(text: string): Citation[] {
  type Tok = { at: number; end: number; kind: "law" | "sub" | "jo" | "stop"; law?: string; sub?: string; jo?: string };
  const toks: Tok[] = [];
  for (const m of text.matchAll(LAW_RE)) {
    const name = m[1];
    const k = lawKeyOf(name);
    if (NOT_LAW.has(k) || k.length < 3 || /[·ㆍ]법/.test(name)) continue;
    // 바로 뒤가 '제N조'·'시행령'이 아니면(설명 속 '근로기준법은…') 이름만 기억한다
    toks.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, kind: "law", law: name, sub: m[2] });
  }
  for (const m of text.matchAll(SUB_ONLY_RE)) {
    const at = m.index ?? 0;
    if (toks.some((t) => t.kind === "law" && t.at <= at && at < t.end)) continue;
    toks.push({ at, end: at + m[0].length, kind: "sub", sub: m[1] });
  }
  for (const m of text.matchAll(STOP_RE)) {
    const at = m.index ?? 0;
    if (toks.some((t) => t.at <= at && at < t.end)) continue;
    toks.push({ at, end: at + m[0].length, kind: "stop" });
  }
  for (const m of text.matchAll(JO_RE)) toks.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, kind: "jo", jo: m[2] ? `${m[1]}의${m[2]}` : m[1] });
  toks.sort((a, b) => a.at - b.at);

  const out: Citation[] = [];
  let base: string | null = null; // 마지막 법률(본법) 이름
  let cur: string | null = null; // 지금 이어지는 법령(시행령 포함)
  let lastEnd = -1;
  let start = -1; // 이 근거를 누를 글자 시작(법 이름부터)
  for (const t of toks) {
    const gap = lastEnd < 0 ? "" : text.slice(lastEnd, t.at);
    const broken = lastEnd < 0 || /[.\n。!?]/.test(gap) || gap.length > 50;
    if (t.kind === "law") {
      base = t.law!;
      cur = officialName(t.law!, t.sub);
      start = t.at;
      lastEnd = t.end;
      continue;
    }
    if (t.kind === "stop") {
      cur = null;
      lastEnd = t.end;
      continue;
    }
    if (t.kind === "sub") {
      if (!base || broken) {
        cur = null;
        continue;
      }
      cur = officialName(base, t.sub);
      start = t.at;
      lastEnd = t.end;
      continue;
    }
    // 조: 법 이름 바로 뒤(띄어쓰기만)이거나, 앞 조에 짧은 연결(·, 및)로 이어질 때만. '…넘거나(제50조)'처럼 떨어진 조는 어느 법인지 모르므로 뺀다
    const near = /^\s*$/.test(gap) || (/^[\s·ㆍ,및와과또는]*$/.test(gap) && gap.length <= 6);
    if (!cur || broken || !near) {
      cur = null;
      continue;
    }
    const s = start >= 0 ? start : t.at;
    out.push({ law: cur, jo: t.jo!, at: s, len: t.end - s });
    start = -1;
    lastEnd = t.end;
  }
  return out;
}

/** 조 번호 → 법제처 JO 값(6자리: 조 4자리 + 가지 2자리). "17의2" → "001702" */
export function joParam(jo: string) {
  const [n, g] = jo.split("의");
  return `${n.padStart(4, "0")}${(g ?? "0").padStart(2, "0")}`;
}

/** 근거 한 곳을 가리키는 키 */
export const citeKey = (law: string, jo: string) => `${lawKeyOf(law)}#${jo}`;

/** 앱 안 조문 보기 주소 */
export const lawViewHref = (law: string, jo?: string) => `/settings/laws/view?law=${encodeURIComponent(law)}${jo ? `#jo-${jo}` : ""}`;

// ── 조문 본문 속 조항·별지(대표 2026-12-24 "본문에 언급된 조항이나 별지는?" → 진행) ─────────────────

/** 시행령·시행규칙 → 본법 이름 */
export const baseLawOf = (law: string) => law.replace(/\s?(시행령|시행규칙)$/, "");

export type InnerCite = { law: string; jo: string; at: number; len: number };

// '법 제58조', '영 제5조', '규칙 제3조', '같은 법 시행령 제2조', '「자동차관리법」 제71조', 홀로 '제132조'(같은 법령)
const INNER_RE = /(「([^」]+)」\s?(?:(시행령|시행규칙)\s?)?|(?<![가-힣])(법|영|규칙)\s|(?<![가-힣])(?:같은\s?법\s?)?(시행령|시행규칙)\s?)?제\s?(\d+)조(?:의\s?(\d+))?/g;

/**
 * 조문 본문 속 다른 조항을 찾는다. law = 이 조문이 든 법령(정식 이름).
 * '법 제N조' → 본법, '영 제N조' → 시행령, '규칙 제N조' → 시행규칙, 「…」 → 그 법령, 이름 없는 '제N조' → 같은 법령.
 * '제1항제2호'처럼 조가 없는 말은 같은 조 안이라 뺀다. 자기 조는 뺀다(selfJo).
 */
export function innerCites(law: string, text: string, selfJo?: string): InnerCite[] {
  const base = baseLawOf(law);
  const out: InnerCite[] = [];
  for (const m of text.matchAll(INNER_RE)) {
    const jo = m[7] ? `${m[6]}의${m[7]}` : m[6];
    let target = law;
    if (m[2]) target = officialName(m[2].trim(), m[3]);
    else if (m[4] === "법") target = base;
    else if (m[4] === "영") target = `${base} 시행령`;
    else if (m[4] === "규칙") target = `${base} 시행규칙`;
    else if (m[5]) target = `${base} ${m[5]}`;
    else {
      // '같은 법 시행규칙 제3조 및 제20조'처럼 앞 조항에 짧게 이어지면 앞 법령
      const prev = out[out.length - 1];
      const gap = prev ? text.slice(prev.at + prev.len, m.index ?? 0) : "";
      if (prev && gap.length <= 6 && /^[\s·ㆍ,및와과또는]*$/.test(gap)) target = prev.law;
    }
    // 조문 머리('제134조(제목)')와 자기 조는 링크가 필요 없다
    if (lawKeyOf(target) === lawKeyOf(law) && jo === selfJo) continue;
    out.push({ law: target, jo, at: m.index ?? 0, len: m[0].length });
  }
  return out;
}

export type FormCite = { kind: "별지" | "별표"; no: number; branch: number; at: number; len: number };
const FORM_RE = /(별지)\s?제\s?(\d+)호(?:의\s?(\d+))?\s?서식|(별표)\s?(\d+)(?:의\s?(\d+))?/g;

/** 조문 본문 속 '별지 제89호의3서식'·'별표 21의6' */
export function formCites(text: string): FormCite[] {
  return [...text.matchAll(FORM_RE)].map((m) =>
    m[1]
      ? { kind: "별지" as const, no: Number(m[2]), branch: Number(m[3] ?? 0), at: m.index ?? 0, len: m[0].length }
      : { kind: "별표" as const, no: Number(m[5]), branch: Number(m[6] ?? 0), at: m.index ?? 0, len: m[0].length },
  );
}

/**
 * 받은 조문 글을 보기 좋게: 첫 줄 '제N조(제목)'은 화면 제목과 겹쳐 빼고,
 * 법제처 글에서 '…다. <개정 …>가. …나. …'처럼 목이 한 줄에 붙어 온 것을 목마다 줄을 나눈다(가·나·다 차례가 이어질 때만).
 */
export function tidyArticle(body: string, jo: string) {
  const lines = body.split("\n");
  const head = `제${jo.replace("의", "조의")}${jo.includes("의") ? "" : "조"}`;
  if (lines[0]?.replace(/\s/g, "").startsWith(head) && /^\s*제\s?\d+조(?:의\s?\d+)?\s?\([^)]*\)\s*$/.test(lines[0])) lines.shift();
  const MOK = "가나다라마바사아자차카타파하";
  return lines
    .map((line) => {
      const at: number[] = [];
      let from = 1;
      for (const ch of MOK) {
        const i = line.indexOf(`${ch}. `, from);
        if (i < 0) break;
        at.push(i);
        from = i + 2;
      }
      // 가·나 둘 이상이 줄 가운데에 붙어 있을 때만(줄 처음 '가.'은 이미 나뉜 것)
      if (at.length < 2) return line;
      let out = "";
      let last = 0;
      for (const i of at) {
        out += `${line.slice(last, i).trimEnd()}\n`;
        last = i;
      }
      return out + line.slice(last);
    })
    .join("\n");
}
