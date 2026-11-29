import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadShopInfo } from "@/modules/platform/shop";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { payLimits } from "@/modules/help/pay-items";
import { getSlip, slipPeople } from "@/modules/staff/payroll";
import { requireUser, userMessage } from "../../../_lib/session";
import { HelpButton } from "../../../_help-drawer";
import { ErrorBox, PageTitle } from "../../../_ui";
import { PdfButton, PrintButton } from "../../../reports/print-button";
import { SlipSheet } from "../../_sheet";

/** 임금명세서(근로기준법 제48조 2항): 본인(지급 뒤) 또는 대표·회계. 인쇄·PDF 저장 */
export default async function PayslipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const db = await getDb();
  let data: Awaited<ReturnType<typeof getSlip>>;
  try {
    data = await getSlip(db, user, id);
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const { s, r, d } = data;
  const shop = await loadShopInfo(db);
  const limits = payLimits(await loadPolicy(db, seoulDate()));
  const person = (await slipPeople(db, [s.userId])).get(s.userId);
  const office = can(user, "payroll.view");
  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="payroll.slip"
          sub={`${shop.name || "사업장"} · 지급일 ${r.payDate}`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <PrintButton />
              <PdfButton fileName={`임금명세서_${r.ym}_${d.name}`} />
              <Link
                href={office ? `/payroll/${r.ym}` : "/payroll/me"}
                className="text-sm text-[var(--accent)]"
              >
                ← 돌아가기
              </Link>
            </div>
          }
        >
          {r.ym} 임금명세서 · {d.name}
        </PageTitle>
        {office && !person?.birth && (
          <p className="mb-3 rounded-md border border-[var(--line)] bg-[var(--warn-soft)] px-3 py-2 text-xs">
            근로자 명부에 생년월일이 없습니다. 법정 기재 사항(근로자를 특정할 정보)이라{" "}
            <Link href={`/staff/${s.userId}`} className="text-[var(--accent)]">
              직원 정보
            </Link>
            에서 넣어 주세요.
          </p>
        )}
      </div>
      <section className="slip-page rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] print:rounded-none print:border-0 print:bg-transparent print:p-0 print:shadow-none">
        <div className="mb-1 flex justify-end print:hidden">
          <HelpButton topic={{ kind: "panel", id: "pay.slip" }} name="임금명세서" />
        </div>
        <SlipSheet ym={r.ym} payDate={r.payDate} paid={r.status === "paid"} shop={shop} d={d} person={person} limits={limits} />
        <p className="mt-3 text-xs text-[var(--muted)] print:hidden">
          궁금한 점은 회계 담당에게 물어 주세요. 항목 이름 옆 ?를 누르면 과세·비과세와 법적 근거가 나옵니다.
          &lsquo;PDF 저장&rsquo;을 누르고 인쇄 창의 대상(프린터)에서 &lsquo;PDF로 저장&rsquo;을 고르면 파일로 받습니다.
        </p>
      </section>
    </>
  );
}
