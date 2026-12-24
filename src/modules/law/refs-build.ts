// 앱 글(src 아래 .ts·.tsx)에서 법령 근거를 모아 refs.json 을 만든다. 시험(tests/unit/law-refs.test.ts)이 refs.json 이 최신인지 본다.
// 새 근거 글을 넣고 시험이 실패하면: LAW_REFS_WRITE=1 npx vitest run tests/unit/law-refs.test.ts
// 서버에서는 쓰지 않는다(파일을 읽으므로 시험 전용).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { citeKey, findCitations } from "./cite";

export type LawRefPlace = { where: string; text: string };
export type LawRef = { law: string; jo: string; places: LawRefPlace[] };

/** 파일 자리 → 대표가 알아볼 곳 이름(앞에서부터 맞는 것) */
const PLACES: [string, string][] = [
  ["src/modules/help/pay-items", "도움말 › 급여 항목"],
  ["src/modules/help/glossary", "도움말 › 용어집"],
  ["src/modules/help/fields", "도움말 › 입력 칸"],
  ["src/modules/help/panels", "도움말 › 패널"],
  ["src/modules/help/foreign", "도움말 › 외국인 직원 안내"],
  ["src/modules/help/", "도움말 › 화면"],
  ["src/modules/platform/policy-meta", "설정 › 정책값 근거"],
  ["src/app/settings/fixed-values", "설정 › 법정 값"],
  ["src/modules/staff/daily", "인사 › 일용직"],
  ["src/modules/staff/contract", "인사 › 근로계약서"],
  ["src/app/staff/daily", "인사 › 일용직"],
  ["src/app/staff/docs", "인사 › 근로계약서"],
  ["src/modules/staff/leave", "인사 › 휴가·연차"],
  ["src/app/staff/leave", "인사 › 휴가·연차"],
  ["src/modules/staff/payroll", "급여"],
  ["src/modules/staff/income-tax", "급여 › 소득세"],
  ["src/app/payroll", "급여"],
  ["src/modules/staff/exit", "인사 › 퇴직"],
  ["src/app/staff/exit", "인사 › 퇴직"],
  ["src/modules/staff/training", "인사 › 교육"],
  ["src/app/training", "인사 › 교육"],
  ["src/modules/staff/", "인사"],
  ["src/app/staff", "인사"],
  ["src/modules/money/tax", "회계 › 세금"],
  ["src/modules/money/", "회계"],
  ["src/app/money", "회계"],
  ["src/modules/messaging", "문자·알림톡"],
  ["src/modules/site", "홈페이지"],
  ["src/app/site", "홈페이지"],
  ["src/modules/quality", "품질·법규"],
  ["src/modules/auth", "보안·계정"],
  ["src/modules/dashboard", "할 일"],
  ["src/app/rules", "취업규칙"],
  ["src/modules/platform", "앱 기준"],
  ["src/db/", "앱 기준"],
];
export const placeOf = (file: string) => PLACES.find(([p]) => file.startsWith(p))?.[1] ?? "앱 글";

const SKIP = ["src/modules/law/", "src/modules/help/route-help"];

function files(dir: string, out: string[] = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** 주석은 개발 메모라 빼고, 글자(따옴표 안) 줄만 본다 */
function strip(line: string) {
  const t = line.trim();
  if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return "";
  return line.replace(/\s\/\/\s.*$/, "");
}

/** 근거가 든 글자 덩어리(따옴표 안)를 짧게 */
function snippet(line: string, at: number) {
  let s = 0;
  let e = line.length;
  for (let i = at; i >= 0; i--) if (`"'\``.includes(line[i])) { s = i + 1; break; }
  for (let i = at; i < line.length; i++) if (`"'\``.includes(line[i])) { e = i; break; }
  // 긴 글은 근거 앞뒤 한 문장쯤만(\n·마침표에서 자름)
  const lit = line.slice(s, e);
  const rel = at - s;
  const head = lit.slice(Math.max(0, rel - 80), rel);
  const cut = Math.max(head.lastIndexOf("\\n"), head.lastIndexOf(". "));
  const from = rel - head.length + (cut >= 0 ? cut + 2 : 0);
  const tail = lit.slice(rel, rel + 120);
  const stop = [tail.indexOf("\\n"), tail.search(/[.]\s/)].filter((i) => i > 0);
  const to = rel + (stop.length ? Math.min(...stop) + 1 : tail.length);
  // 화면 꾸밈 글자(<p>·</p>·{…}·&&)는 빼고 글만(대표 2026-12-24 화면에 '</p>'가 보임)
  const t = lit
    .slice(from, to)
    .replace(/\$\{[^}]*\}/g, "…")
    .replace(/\{[^}]*\}/g, "…")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/\*\*/g, "")
    .replace(/^[\s>&|}·]+|[\s<{}]+$/g, "")
    .trim();
  return `${from > 0 && cut < 0 ? "…" : ""}${t}${to < lit.length && !stop.length ? "…" : ""}`;
}

export function buildLawRefs(root: string): LawRef[] {
  const map = new Map<string, LawRef>();
  for (const f of files(join(root, "src")).sort()) {
    const rel = relative(root, f).replaceAll("\\", "/");
    if (SKIP.some((s) => rel.startsWith(s))) continue;
    const where = placeOf(rel);
    for (const raw of readFileSync(f, "utf8").split("\n")) {
      const line = strip(raw);
      if (!line.includes("조")) continue;
      for (const c of findCitations(line)) {
        const k = citeKey(c.law, c.jo);
        const r = map.get(k) ?? { law: c.law, jo: c.jo, places: [] };
        const text = snippet(line, c.at);
        if (!r.places.some((p) => p.where === where && p.text === text)) r.places.push({ where, text });
        map.set(k, r);
      }
    }
  }
  const joNum = (j: string) => j.split("의").map(Number);
  return [...map.values()].sort((a, b) => a.law.localeCompare(b.law, "ko") || joNum(a.jo)[0] - joNum(b.jo)[0] || (joNum(a.jo)[1] ?? 0) - (joNum(b.jo)[1] ?? 0));
}
