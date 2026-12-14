import Link from "@/app/_link";
import { FOREIGN_GUIDE, FOREIGN_GUIDE_CHECKED_ON } from "@/modules/help/foreign-guide";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, PageTitle } from "../../_ui";

/** 외국인 직원 고용 안내: 체류 자격 확인, 기한이 있는 신고, 안전·교육, 계약·보험·기숙사, 물어볼 곳 */
export default async function ForeignStaffGuidePage() {
  await requireUser();
  return (
    <>
      <PageTitle
        help="help.foreignStaff"
        sub={`외국인 직원을 뽑고 쓰는 동안 회사가 챙길 일을 순서대로 적었습니다. 법과 기한은 ${FOREIGN_GUIDE_CHECKED_ON}에 확인한 것이며, 신고 전에 1345·1350에 한 번 더 확인하세요.`}
        actions={
          <Link href="/staff" className={buttonClass("secondary")}>
            직원 명부
          </Link>
        }
      >
        외국인 직원 고용 안내
      </PageTitle>
      <nav className="mb-4 flex flex-wrap gap-2 text-sm" aria-label="설명서 차례">
        {FOREIGN_GUIDE.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-md border border-[var(--line)] px-3 py-1.5 hover:border-[var(--accent)]">
            {s.title.replace(/:.*$/, "")}
          </a>
        ))}
      </nav>
      <div className="space-y-4">
        {FOREIGN_GUIDE.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-20">
            <Card title={s.title} help={{ kind: "panel", id: "help.foreignSection" }}>
              <p className="text-sm leading-relaxed">{s.intro}</p>
              <div className="mt-3 grid gap-4 xl:grid-cols-2">
                {s.blocks.map((b) => (
                  <div key={b.title} className="rounded-md border border-[var(--line)] p-3">
                    <h3 className="text-sm font-semibold">{b.title}</h3>
                    {b.note && <p className="mt-1 rounded bg-[var(--warn-soft)] px-2 py-1 text-xs leading-relaxed">{b.note}</p>}
                    <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
                      {b.steps.map((st) => (
                        <li key={st.t}>
                          <span className="font-medium">{st.t}</span>
                          {st.d && <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">{st.d}</p>}
                        </li>
                      ))}
                    </ol>
                    {b.links && (
                      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                        {b.links.map((l) => (
                          <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                            {l.label}
                          </a>
                        ))}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {s.tips && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-[var(--muted)]">
                  {s.tips.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        ))}
      </div>
    </>
  );
}
