// 테크베이에서 불러온 상담 '기타 요구' 글 보기 좋게 나누기·메모에서 반납일(희망 납기) 읽기. 화면과 서버가 같이 쓴다(DB 없음).
// 대표 요청 2026-12-01: "기타 요구에 테크베이 앱에서 불러온 것을 구분하여 보기 좋게 나열하라", "희망 납기도 메모 분석하여 넣고 있는가?"
// 저장 글 모양(partner/service importTechbayOrders): 1줄 '테크베이 주문 (요청 YYYY-MM-DD)', 작업 항목 '[묶음] 내용' 한 줄씩, '메모: …', '외장: …'

export type MemoLine = { text: string; steps: string[] };
/** late = 메모의 '누락N'에 같은 글이 있는 줄(처음 주문에 없다가 나중에 더해진 요청, 빠뜨리지 않게 표시) */
export type TechbayNeeds = { head: string; items: { type: string; content: string; late?: string }[]; memo: MemoLine[]; color: string; other: string[] };

/** 메모 한 덩어리 → 문장·제목(<휴일 반납 시>)·번호 단계(1. 2. …)로 나눈다 */
export function memoLines(memo: string): MemoLine[] {
  const t = memo
    .replace(/[ \t]+/g, " ")
    .replace(/\s*(<[^>]{1,30}>)\s*/g, "\n$1 ")
    .replace(/\s+(?=\d{1,2}\s*\/\s*\d{1,2}\s*(\(|까지|반납))/g, "\n")
    .replace(/(니다|세요|바랍니다|해요)\.\s*/g, "$1.\n")
    .replace(/\s+(?=(누락|사유|불량)\s*\d+\s*[:：])/g, "\n")
    .replace(/\s+(?=\d{1,2}\.\s)/g, "\n");
  const out: MemoLine[] = [];
  for (const raw of t.split("\n")) {
    const s = raw.trim();
    if (!s) continue;
    // 번호 단계는 바로 앞 줄 아래에 둔다
    if (/^\d{1,2}\.\s/.test(s) && out.length) out[out.length - 1].steps.push(s.replace(/^\d{1,2}\.\s*/, ""));
    else out.push({ text: s, steps: [] });
  }
  return out;
}

/** 테크베이에서 불러온 '기타 요구' 글이면 나눠서, 아니면 null */
export function parseTechbayNeeds(text: string | null | undefined): TechbayNeeds | null {
  if (!text || !/^테크베이 주문/.test(text.trim())) return null;
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  const head = lines.shift()!;
  const r: TechbayNeeds = { head, items: [], memo: [], color: "", other: [] };
  // '메모:' 다음 줄부터 '외장:' 전까지는 모두 메모(메모 안의 '[M2] A구역' 같은 말을 작업 항목으로 읽지 않게)
  let inMemo = false;
  for (const l of lines) {
    if (/^외장\s*:/.test(l)) {
      r.color = l.replace(/^외장\s*:\s*/, "");
      inMemo = false;
    } else if (/^메모\s*:/.test(l)) inMemo = true;
    else if (!inMemo) {
      const m = /^\[([^\]]*)\]\s*(.*)$/.exec(l);
      if (m) r.items.push({ type: m[1], content: m[2] });
      else r.other.push(l);
    }
  }
  const memo = memoOf(lines);
  if (memo) r.memo = memoLines(memo);
  const flat = (s: string) => s.replace(/\s+/g, "");
  for (const m of r.memo) {
    const k = /^누락\s*(\d+)\s*:\s*(.+)$/.exec(m.text);
    if (!k) continue;
    const it = r.items.find((x) => !x.late && flat(x.content) === flat(k[2]));
    if (it) it.late = `누락${k[1]}`;
  }
  // 예전에 한 줄로 붙어 저장된 글(작업 항목·메모가 한 줄)도 나눠 본다
  if (!r.items.length && /\[[^\]]+\]/.test(head)) return parseTechbayNeeds(splitFlat(head));
  return r;
}

/** 메모 부분(메모: 다음부터 외장: 전까지) */
function memoOf(lines: string[]) {
  const i = lines.findIndex((l) => /^메모\s*:/.test(l));
  if (i < 0) return "";
  const j = lines.findIndex((l, k) => k > i && /^외장\s*:/.test(l));
  return lines.slice(i, j < 0 ? undefined : j).join("\n").replace(/^메모\s*:\s*/, "");
}

/** 한 줄로 붙은 글 → 저장 모양으로(작업 항목은 '메모:' 앞에서만 나눈다) */
function splitFlat(s: string) {
  const ci = s.search(/외장\s*:/);
  const color = ci >= 0 ? s.slice(ci) : "";
  const body = ci >= 0 ? s.slice(0, ci) : s;
  const mi = body.search(/메모\s*:/);
  const items = mi >= 0 ? body.slice(0, mi) : body;
  const memo = mi >= 0 ? body.slice(mi) : "";
  return [items.replace(/^(테크베이 주문\s*(\([^)]*\))?)\s*/, "$1\n").replace(/\s*(\[[^\]]+\])/g, "\n$1").trim(), memo.trim(), color.trim()].filter(Boolean).join("\n");
}

/**
 * 메모의 반납일 → 희망 납기(YYYY-MM-DD). "12/02 (수) 까지", "11/23(월) 까지 반납" 같은 말.
 * 해는 요청일(없으면 오늘)의 해. 요청일보다 두 달 넘게 앞이면 다음 해(12월 요청·1월 반납).
 */
export function dueFromMemo(memo: string | null | undefined, base: string): string | null {
  if (!memo) return null;
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})\s*(?:\([^)]{1,3}\))?\s*(?:일\s*)?(?:까지|반납|내로|이내)/.exec(memo);
  if (!m) return null;
  const mo = Number(m[1]);
  const d = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const [by, bm] = base.slice(0, 10).split("-").map(Number);
  if (!by) return null;
  const y = mo < bm - 2 ? by + 1 : by;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** 테크베이 외장 글에서 색상 코드만 읽는다(대표 결정 2026-12-04). '판테라 그레이(PG9)' → 'PG9', 'PG9' → 'PG9'.
 *  괄호 안(없으면 글 전체)이 영문·숫자 2~6자일 때만 코드로 본다. 못 읽으면 null(사람이 적음) */
export function colorCodeOf(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const inParen = [...t.matchAll(/[(（]\s*([^()（）]+?)\s*[)）]/g)].map((m) => m[1]);
  for (const c of [...inParen.reverse(), ...(inParen.length ? [] : [t])]) {
    const code = c.replace(/\s+/g, "").toUpperCase();
    if (/^(?=.*[A-Z])[A-Z0-9]{2,6}$/.test(code)) return code;
  }
  return null;
}

/**
 * 목록에 보일 메모: 늘 같은 문구('부품 수급이 불가하여 … 공유 부탁드립니다.', '<휴일 반납 시>' 안내 문단)를 뺀다(대표 2026-12-14 "늘 같은 문구는 빼라").
 * 원문은 그대로 저장하고 보일 때만 뺀다. 안내 뒤에 다른 글이 있으면 남긴다
 */
export function memoWithoutHolidayNote(memo: string | null | undefined): string {
  // 늘 같은 '부품 수급이 불가하여 … 카톡방에 공유 부탁드립니다.' 문장도 뺀다(대표 2026-12-14 "늘 같은 문구는 빼라")
  const t = (memo ?? "").replace(/\r\n?/g, "\n").replace(/부품\s*수급이\s*불가하여[^]*?공유\s*부탁드립니다\.?/g, "");
  const head = /<\s*휴일\s*반납[^>]*>/.exec(t);
  if (!head) return t.trim();
  const rest = t.slice(head.index);
  // 안내 끝 = 마지막 번호 단계(1. 2. …)가 있는 줄의 끝. 한 줄로 온 메모(줄바꿈 없음)도 같다. 번호 단계가 없으면 다음 빈 줄까지
  let end = -1;
  for (const m of rest.matchAll(/(?:^|\s)\d{1,2}\s*[.)]\s/g)) end = m.index + m[0].length;
  if (end >= 0) {
    const nl = rest.indexOf("\n", end);
    end = nl < 0 ? rest.length : nl;
  } else {
    const blank = rest.search(/\n\s*\n/);
    end = blank < 0 ? rest.length : blank;
  }
  return (t.slice(0, head.index) + rest.slice(end)).replace(/\n{3,}/g, "\n\n").trim();
}
