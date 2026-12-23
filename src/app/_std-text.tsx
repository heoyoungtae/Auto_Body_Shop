// 글 속 조항 번호(STD-02 5절, 총람 Q.6, F-02-01, 부록 B …)를 눌러 앱 안 사내 표준서로 가게 한다(2026-11-19).
// 법령 근거('근로기준법 제53조')는 앱 안 조문 보기로 가고, 개정 확인 전이면 '개정' 표시가 붙는다(2026-12-23).
import Link from "@/app/_link";
import { findCitations } from "@/modules/law/cite";
import { linkifyStd } from "@/modules/quality/std-ref";
import { LawRef } from "./_law-ref";

/** 표준서 번호 없는 조각 안의 법령 근거를 잇는다 */
function WithLaw({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const cites = text.includes("조") ? findCitations(text) : [];
  if (!cites.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let last = 0;
  cites.forEach((c, i) => {
    if (c.at > last) out.push(<span key={`t${i}`}>{text.slice(last, c.at)}</span>);
    out.push(<LawRef key={`l${i}`} text={text.slice(c.at, c.at + c.len)} law={c.law} jo={c.jo} onNavigate={onNavigate} />);
    last = c.at + c.len;
  });
  if (last < text.length) out.push(<span key="end">{text.slice(last)}</span>);
  return <>{out}</>;
}

export function StdText({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const segs = linkifyStd(text);
  if (segs.length === 1 && !segs[0].href) return <WithLaw text={text} onNavigate={onNavigate} />;
  return (
    <>
      {segs.map((s, i) =>
        s.href ? (
          <Link key={i} href={s.href} onClick={onNavigate} className="text-[var(--accent)] underline decoration-dotted underline-offset-2" title="사내 표준서에서 보기">
            {s.text}
          </Link>
        ) : (
          <WithLaw key={i} text={s.text} onNavigate={onNavigate} />
        ),
      )}
    </>
  );
}
