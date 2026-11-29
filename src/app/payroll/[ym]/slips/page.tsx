import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { payLimits } from "@/modules/help/pay-items";
import { loadPolicy } from "@/modules/platform/policy";
import { loadShopInfo } from "@/modules/platform/shop";
import { seoulDate } from "@/modules/platform/time";
import { getRun, slipPeople } from "@/modules/staff/payroll";
import { requireUser } from "../../../_lib/session";
import { Notice, PageTitle } from "../../../_ui";
import { PdfButton, PrintButton } from "../../../reports/print-button";
import { SlipSheet } from "../../_sheet";

/** 한 달 치 임금명세서 한꺼번에 인쇄·PDF(한 사람 한 쪽). 대표·회계만 */
export default async function PayslipBatchPage({ params }: { params: Promise<{ ym: string }> }) {
  const { ym } = await params;
  const user = await requireUser();
  if (!can(user, "payroll.view"))
    return <p className="text-sm text-[var(--muted)]">명세서 한꺼번에 인쇄는 대표·회계 담당만 씁니다.</p>;
  const db = await getDb();
  const data = await getRun(db, user, ym);
  if (!data) notFound();
  const { r, slips } = data;
  const shop = await loadShopInfo(db);
  const limits = payLimits(await loadPolicy(db, seoulDate()));
  const people = await slipPeople(db, slips.map((x) => x.s.userId));
  const paid = r.status === "paid";
  const noBirth = slips.filter((x) => !people.get(x.s.userId)?.birth).map((x) => x.d.name);
  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="payroll.slips"
          sub={`${r.docNo} · ${slips.length}명 · 지급일 ${r.payDate} · 한 사람이 한 쪽씩 나옵니다`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <PrintButton />
              <PdfButton fileName={`임금명세서_${ym}_전체`} />
              <Link href={`/payroll/${ym}`} className="text-sm text-[var(--accent)]">
                ← 급여대장
              </Link>
            </div>
          }
        >
          {ym} 임금명세서 전체
        </PageTitle>
        {!paid && (
          <Notice>아직 지급 전이라 금액이 바뀔 수 있습니다. 직원에게 줄 명세서는 지급 뒤에 인쇄하세요.</Notice>
        )}
        {noBirth.length > 0 && (
          <Notice>근로자 명부에 생년월일이 없는 사람: {noBirth.join(", ")}. 직원 정보에서 넣으면 명세서에 나옵니다.</Notice>
        )}
      </div>
      <div className="grid gap-6 print:block">
        {slips.map(({ s, d }) => (
          <section
            key={s.id}
            className="slip-page rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 print:rounded-none print:border-0 print:bg-transparent print:p-0"
          >
            <SlipSheet ym={ym} payDate={r.payDate} paid={paid} shop={shop} d={d} person={people.get(s.userId)} limits={limits} />
          </section>
        ))}
      </div>
    </>
  );
}
