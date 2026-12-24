// 설정 › 법령 근거 › 별표·서식 보기(대표 2026-12-24 "서식 링크를 누르면 다운로드만 되는데. 미리보기가 먼저 나오고 내려받기 버튼은 그 속에"):
// 법제처 PDF를 앱을 거쳐(/api/law-file) 바로 보기로 띄우고, 내려받기 단추는 이 화면 안에 둔다.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { lawViewHref } from "@/modules/law/cite";
import { decodeEnt, flSeqOf, lawDetail, matchByl, type Byl } from "@/modules/law/store";
import { lawLink } from "@/modules/platform/policy-meta";
import { requireUser } from "../../../_lib/session";
import { Empty, PageTitle } from "../../../_ui";

export default async function LawFormPage({ searchParams }: { searchParams: Promise<{ law?: string; no?: string; branch?: string; kind?: string }> }) {
  const q = await searchParams;
  await requireUser();
  const law = String(q.law ?? "").trim();
  const kind = q.kind === "별표" ? "별표" : "별지";
  const no = Number(q.no ?? 0);
  const branch = Number(q.branch ?? 0);
  const db = await getDb();
  const { cur } = law ? await lawDetail(db, law) : { cur: null };
  const b = matchByl((cur?.byl as Byl[] | null) ?? [], kind, no, branch);
  const pdf = b ? flSeqOf(b.pdf) : "";
  const hwp = b ? flSeqOf(b.file) : "";
  const label = `${kind} ${no}${branch ? `의${branch}` : ""}`;
  const btn = "inline-flex h-8 items-center rounded-md border border-[var(--line)] bg-[var(--surface)] px-3 text-sm hover:bg-[var(--surface-2)]";
  return (
    <>
      <PageTitle help="settings.lawForm" crumbs={[{ label: law || "법령", href: lawViewHref(law) }]} sub={b ? `${law} ${label}` : undefined}>
        {b ? decodeEnt(b.title) : label}
      </PageTitle>
      {!b ? (
        <Empty>
          이 별표·서식을 아직 받지 못했습니다. 매일 새벽 확인이나 설정 › 법령 근거 &lsquo;지금 확인&rsquo; 뒤에 다시 여세요.{" "}
          <a href={lawLink(law)} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
            국가법령정보센터에서 보기
          </a>
        </Empty>
      ) : (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {pdf && (
              <a href={`/api/law-file?f=${pdf}&dl=1`} className={btn}>
                PDF 내려받기
              </a>
            )}
            {hwp && (
              <a href={`/api/law-file?f=${hwp}&dl=1`} className={btn}>
                한글 파일 내려받기
              </a>
            )}
            {pdf && (
              <a href={`/api/law-file?f=${pdf}`} target="_blank" rel="noreferrer" className={btn}>
                새 창으로 열기
              </a>
            )}
            <Link href={lawViewHref(law)} className="text-sm text-[var(--accent)]">
              조문으로 돌아가기
            </Link>
          </div>
          {pdf ? (
            <iframe title={decodeEnt(b.title)} src={`/api/law-file?f=${pdf}`} className="h-[calc(100dvh-12rem)] min-h-96 w-full rounded-md border border-[var(--line)] bg-white" />
          ) : (
            <Empty>법제처가 이 서식의 PDF를 주지 않습니다. 한글 파일을 내려받아 여세요.</Empty>
          )}
        </div>
      )}
    </>
  );
}
