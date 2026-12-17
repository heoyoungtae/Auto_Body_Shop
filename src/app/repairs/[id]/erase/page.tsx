import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { erasePlan } from "@/modules/repair/erase-test";
import { RO_STATUS_LABEL } from "@/modules/repair/rules";
import { AssistForm } from "../../../_assist";
import { TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, buttonClass, Card, ErrorBox, PageTitle, fmtTime } from "../../../_ui";
import { eraseTestAction } from "../../erase-actions";

/** 시험 입력 수리 건 지우기(대표만): 지울 목록을 먼저 보여 주고, 수리 건 번호를 적어 확인하면 지운다 */
export default async function EraseTestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const back = (
    <Link href={`/repairs/${id}`} className={buttonClass("secondary")}>
      수리 건으로
    </Link>
  );
  const title = (sub: string, docNo?: string) => (
    <PageTitle help="repairs.erase" std="STD-Q 8절" sub={sub} actions={back} crumbs={[{ label: docNo ? `수리 건 ${docNo}` : "수리 건", href: `/repairs/${id}` }]}>
      시험 입력 지우기
    </PageTitle>
  );
  if (!can(user, "repair.erase_test"))
    return (
      <>
        {title("시험 삼아 넣은 수리 건을 지웁니다.")}
        <ErrorBox message="시험 입력 지우기는 대표만 할 수 있습니다(권한표 '시험 입력 지우기')" />
      </>
    );
  const db = await getDb();
  // 설정 › 정책값 '시험 입력 지우기 단추 보이기'가 0(처음 값, 대표 2026-12-05 감춤)이면 화면도 열지 않는다
  if ((await loadPolicy(db, seoulDate()))["repair.erase_test_button"] !== 1)
    return (
      <>
        {title("시험 삼아 넣은 수리 건을 지웁니다.")}
        <ErrorBox message="시험 입력 지우기는 감춰져 있습니다. 쓰려면 설정 › 정책값 › 고객·수리 업무에서 '시험 입력 지우기 단추 보이기'를 1로 바꾸세요." />
        <Link href="/settings/policies?key=repair.erase_test_button" className="text-sm text-[var(--accent)]">
          설정 열기
        </Link>
      </>
    );
  const p = await erasePlan(db, id);
  return (
    <>
      {title(`${p.ro.docNo} · ${p.customer} · ${p.vehicle} · 입고 ${fmtTime(p.ro.inAt)}`, p.ro.docNo)}
      <ErrorBox message={error} />
      <Card title="지울 것" help={{ kind: "panel", id: "repairs.erase" }} actions={<Badge>{RO_STATUS_LABEL[p.ro.status]}</Badge>}>
        <ul className="space-y-1 text-sm">
          {p.del.map((d) => (
            <li key={d.label}>
              <b>{d.label}</b>: {d.items.join(", ")}
            </li>
          ))}
          {p.files > 0 && (
            <li>
              <b>보관 파일</b>: {p.files}개(사진·서명)
            </li>
          )}
        </ul>
        {p.unlink.length > 0 && (
          <>
            <p className="mt-3 text-sm font-medium">지우지 않고 연결만 끊음</p>
            <ul className="list-disc pl-5 text-sm">
              {p.unlink.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-3 text-sm font-medium">그대로 둠</p>
        <p className="text-sm text-[var(--muted)]">{p.keep.join(" · ")}</p>
      </Card>
      <Card title="지우기" help={{ kind: "panel", id: "repairs.eraseDo" }}>
        {p.blockers.length ? (
          <>
            <p className="mb-2 text-sm">아래 기록이 이 건에 이어져 있어 지울 수 없습니다. 그 기록을 먼저 취소·정리하세요.</p>
            <ul className="list-disc pl-5 text-sm text-[var(--danger)]">
              {p.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </>
        ) : (
          <AssistForm id={`erase-${p.ro.id}`} action={eraseTestAction} className="grid gap-3 md:grid-cols-2" guard={false} draft={false}>
            <input type="hidden" name="roId" value={p.ro.id} />
            <TextField help="repairs.eraseConfirm" name="confirmNo" defaultValue="" placeholder={p.ro.docNo} autoComplete="off" />
            <TextField help="repairs.eraseReason" name="reason" defaultValue="시험 입력" suggestions={[{ value: "시험 입력" }, { value: "잘못 만든 수리 건" }]} />
            <p className="text-sm text-[var(--muted)] md:col-span-2">지우면 되돌릴 수 없습니다. 지운 목록과 까닭은 감사 로그에 남습니다.</p>
            <div className="md:col-span-2">
              <SubmitButton>{p.ro.docNo} 지우기</SubmitButton>
            </div>
          </AssistForm>
        )}
      </Card>
    </>
  );
}
