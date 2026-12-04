// 규칙 한눈에 엑셀 내려받기(설정 › 규칙 한눈에 › 엑셀로 받기). 보기용 목록이다(올리기는 각 기준 화면에서).
import { RULE_BUNDLES, RULE_GROUPS, RULE_STATES, RULES } from "@/modules/platform/rule-index";
import { writeXlsx } from "@/modules/platform/xlsx-write";
import { seoulDate } from "@/modules/platform/time";
import { currentUser } from "../../_lib/session";

export async function GET() {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const name = `규칙한눈에_${seoulDate()}.xlsx`;
  const file = writeXlsx([
    {
      name: "규칙 한눈에",
      header: true,
      widths: [12, 56, 14, 40, 18, 60],
      rows: [["분야", "규칙", "지금", "고치는 곳", "옮길 묶음", "메모"], ...RULES.map((r) => [RULE_GROUPS[r.g], r.name, RULE_STATES[r.state].label, r.where, r.bundle ? `${r.bundle} · ${RULE_BUNDLES[r.bundle]}` : "", r.note ?? ""])],
    },
  ]);
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
    },
  });
}
