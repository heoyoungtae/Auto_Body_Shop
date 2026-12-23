// 일용직 신고 자료 CSV(근로내용확인신고·일용근로소득 지급명세서에 옮겨 적을 값). 공단 전자신고 올리기 양식과 칸 차례는 확인하지 않았다.
import { getDb } from "@/db/runtime";
import { dailyReport } from "@/modules/staff/daily";
import { currentUser, userMessage } from "../../../../_lib/session";

const cell = (v: string | number | null | undefined) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const ym = new URL(req.url).searchParams.get("ym") ?? "";
  if (!/^\d{4}-\d{2}$/.test(ym)) return new Response("달을 확인해 주세요", { status: 400 });
  let rows;
  try {
    rows = await dailyReport(await getDb(), user, ym);
  } catch (e) {
    return new Response(userMessage(e), { status: 403 });
  }
  const lines = [
    ["성명", "주민등록번호", "직종부호", "근로일", "근로일수", "일평균근로시간", "보수총액", "임금총액", "지급액(과세)", "비과세소득", "소득세", "지방소득세"].join(","),
    ...rows.map((r) => [r.name, r.rrn, r.jobCode, r.dates.join(" "), r.days, r.avgHours, r.insPay, r.wage, r.taxable, r.taxfree, r.incomeTax, r.localTax].map(cell).join(",")),
  ];
  const name = encodeURIComponent(`일용직신고자료_${ym}.csv`);
  return new Response("\ufeff" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''${name}`, "cache-control": "private, no-store" },
  });
}
