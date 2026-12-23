// 법령 개정 새 값 후보 경고 띠(대표 2026-12-23 "관련 화면에 경고와 적용 버튼을 두면?"): 그 숫자를 쓰는 화면 맨 위에 띄운다.
// 대표에게는 그 자리 '적용' 단추(법 시행일부터, 지났어도 시행일부터), 다른 직원에게는 '대표 적용 대기'. 일은 막지 않는다.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { lawViewHref } from "@/modules/law/cite";
import { lawWatchStatus } from "@/modules/money/law-watch";
import { DEFAULT_POLICY, isPolicyKey } from "@/modules/platform/policy";
import { policyGroup, type PolicyGroup } from "@/modules/platform/policy-meta";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "./_assist";
import { NumberField } from "./_input";
import { SubmitButton } from "./_submit";
import { policyCandidateAction } from "./settings/actions";

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

export async function PolicyCandBar({ groups, back, owner }: { groups: PolicyGroup[]; back: string; owner: boolean }) {
  const { candidates } = await lawWatchStatus(await getDb());
  const list = candidates.filter((c) => isPolicyKey(c.key) && groups.includes(policyGroup(c.key)));
  if (!list.length) return null;
  const today = seoulDate();
  return (
    <div className="mb-3 space-y-1.5" role="status">
      {list.map((c) => {
        if (!isPolicyKey(c.key)) return null;
        const def = DEFAULT_POLICY[c.key];
        const d = c.effective ? dayDiff(c.effective, today) : 0;
        const when = d > 0 ? `${d}일 뒤 시행` : d === 0 ? "오늘 시행" : `시행일 ${-d}일 지남`;
        return (
          <div key={c.key} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-1.5 text-sm ${d <= 0 ? "border-[var(--danger)]/40 bg-[var(--danger-soft)]" : "border-[var(--warn)]/40 bg-[var(--warn-soft)]"}`}>
            <span className="min-w-0">
              <b>법정 값 미적용</b> · {def.label} {c.current.toLocaleString("ko-KR")}
              {c.value != null ? ` → ${c.value.toLocaleString("ko-KR")}` : " → 조문 보고 값 확인"} {def.unit} ·{" "}
              <Link href={lawViewHref(c.law)} className="text-[var(--accent)] underline">
                {c.law}
              </Link>{" "}
              {c.effective} 시행({when}){d < 0 ? " · 적용하면 시행일부터 바뀌고, 그 뒤 급여대장은 다시 계산해야 합니다" : ""}
            </span>
            {owner ? (
              <AssistForm id={`cand-bar-${c.key}`} action={policyCandidateAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="key" value={c.key} />
                <input type="hidden" name="back" value={back} />
                {c.value == null && <NumberField help="policy.value" name="value" required unit={def.unit} current={c.current} />}
                <SubmitButton variant="secondary">적용</SubmitButton>
              </AssistForm>
            ) : (
              <span className="text-xs text-[var(--muted)]">대표 적용 대기</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
