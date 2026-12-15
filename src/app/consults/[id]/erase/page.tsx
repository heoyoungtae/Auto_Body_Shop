import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { consultErasePlan } from "@/modules/customer/erase-consult";
import { RESULT_LABEL } from "@/modules/customer/rules";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import { TextField } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, buttonClass, Card, ErrorBox, PageTitle, fmtTime } from "../../../_ui";
import { eraseTestConsultAction } from "../../erase-actions";

/** 시험 입력 상담 지우기(대표만): 지울 목록을 먼저 보여 주고, 상담 번호를 적어 확인하면 지운다 */
export default async function EraseConsultPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const back = (
    <Link href={`/consults/${id}`} className={buttonClass("secondary")}>
      상담으로
    </Link>
  );
  const title = (sub: string) => (
    <PageTitle help="consults.erase" std="STD-Q 8절" sub={sub} actions={back}>
      시험 상담 지우기
    </PageTitle>
  );
  if (!can(user, "repair.erase_test"))
    return (
      <>
        {title("시험 삼아 넣은 상담을 지웁니다.")}
        <ErrorBox message="시험 입력 지우기는 대표만 할 수 있습니다(권한표 '시험 입력 지우기')" />
      </>
    );
  const db = await getDb();
  if ((await loadPolicy(db, seoulDate()))["repair.erase_test_button"] !== 1)
    return (
      <>
        {title("시험 삼아 넣은 상담을 지웁니다.")}
        <ErrorBox message="시험 입력 지우기는 감춰져 있습니다. 쓰려면 설정 › 정책값 › 고객·수리 업무에서 '시험 입력 지우기 단추 보이기'를 1로 바꾸세요." />
        <Link href="/settings/policies?key=repair.erase_test_button" className="text-sm text-[var(--accent)]">
          설정 열기
        </Link>
      </>
    );
  const p = await consultErasePlan(db, id);
  return (
    <>
      {title(`${p.cs.docNo} · ${p.customer}${p.vehicle ? ` · ${p.vehicle}` : ""} · 상담 ${fmtTime(p.cs.at)}`)}
      <ErrorBox message={error} />
      <Card title="지울 것" help={{ kind: "panel", id: "consults.erase" }} actions={<Badge>{RESULT_LABEL[p.cs.result]}</Badge>}>
        <ul className="space-y-1 text-sm">
          {p.del.map((d) => (
            <li key={d.label}>
              <b>{d.label}</b>: {d.items.join(", ")}
            </li>
          ))}
          {p.files > 0 && (
            <li>
              <b>보관 파일</b>: 사진 {p.files}개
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
      <Card title="지우기" help={{ kind: "panel", id: "consults.eraseDo" }}>
        {p.blockers.length ? (
          <ul className="list-disc pl-5 text-sm text-[var(--danger)]">
            {p.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        ) : (
          <AssistForm id={`erase-${p.cs.id}`} action={eraseTestConsultAction} className="grid gap-3 md:grid-cols-2" guard={false} draft={false}>
            <input type="hidden" name="consultId" value={p.cs.id} />
            <TextField help="consults.eraseConfirm" name="confirmNo" defaultValue="" placeholder={p.cs.docNo} autoComplete="off" />
            <TextField help="repairs.eraseReason" name="reason" defaultValue="시험 입력" suggestions={[{ value: "시험 입력" }, { value: "잘못 만든 상담" }]} />
            <div className="md:col-span-2">
              <SubmitButton confirm={`${p.cs.docNo} 상담을 지웁니다. 되돌릴 수 없습니다. 지울까요?`}>{p.cs.docNo} 지우기</SubmitButton>
            </div>
          </AssistForm>
        )}
      </Card>
    </>
  );
}
