// 조문 글 속 다른 조항('법 제58조', '제132조')과 별지·별표('별지 제89호의3서식')를 눌러 볼 수 있게(대표 2026-12-24 "본문에 언급된 조항이나 별지는?" → 진행)
import Link from "@/app/_link";
import { formCites, innerCites, lawKeyOf, lawViewHref, tidyArticle } from "@/modules/law/cite";
import { decodeEnt, lawFormHref, matchByl, type Byl } from "@/modules/law/store";
import { lawLink } from "@/modules/platform/policy-meta";

type Part = { at: number; len: number; node: (t: string, k: number) => React.ReactNode };

export function LawBody({ law, jo, body, byl, className }: { law: string; jo: string; body: string; byl: Byl[] | null; className?: string }) {
  const text = tidyArticle(body, jo);
  const parts: Part[] = [];
  for (const c of innerCites(law, text, jo)) {
    const same = lawKeyOf(c.law) === lawKeyOf(law);
    parts.push({
      at: c.at,
      len: c.len,
      node: (t, k) => (
        <Link key={k} href={same ? `#jo-${c.jo}` : lawViewHref(c.law, c.jo)} className="text-[var(--accent)] underline decoration-dotted" title={`${c.law} 제${c.jo.replace("의", "조의")}${c.jo.includes("의") ? "" : "조"}`}>
          {t}
        </Link>
      ),
    });
  }
  for (const c of formCites(text)) {
    const b = byl ? matchByl(byl, c.kind, c.no, c.branch) : null;
    parts.push({
      at: c.at,
      len: c.len,
      node: (t, k) =>
        b ? (
          <Link key={k} href={lawFormHref(law, b)} className="text-[var(--accent)] underline decoration-dotted" title={`${decodeEnt(b.title)} 미리보기`}>
            {t}
          </Link>
        ) : (
          <a key={k} href={lawLink(law)} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline decoration-dotted" title="국가법령정보센터에서 보기">
            {t}
          </a>
        ),
    });
  }
  parts.sort((a, b) => a.at - b.at);
  const out: React.ReactNode[] = [];
  let last = 0;
  parts.forEach((p, i) => {
    if (p.at < last) return; // 겹치면 앞 것만
    out.push(text.slice(last, p.at));
    out.push(p.node(text.slice(p.at, p.at + p.len), i));
    last = p.at + p.len;
  });
  out.push(text.slice(last));
  return <p className={`whitespace-pre-line ${className ?? ""}`}>{out}</p>;
}
