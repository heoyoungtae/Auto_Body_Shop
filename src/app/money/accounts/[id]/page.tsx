import { redirect } from "next/navigation";

// 도움말은 넘겨 간 화면 것(help="credit.ledger")
/** 한 업체 화면은 매출처 원장 조회 하나로 합쳤다(대표 2026-12-04). 예전 주소·알림 링크는 그 업체 원장으로 보낸다 */
export default async function CreditLedgerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const p = new URLSearchParams({ c: id });
  if (q.error) p.set("error", q.error);
  if (q.notice) p.set("notice", q.notice);
  redirect(`/money/accounts/ledger?${p}`);
}
