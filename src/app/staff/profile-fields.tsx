// 근로자 명부 칸(직원 등록·명부 고치기가 같이 쓴다)
import type { ProfileView } from "@/modules/staff/service";
import { CONTRACT_KIND, GENDER } from "@/modules/staff/rules";
import { JOBS, ROSTER_JOBS, jobByTitle } from "@/modules/staff/job-rules";
import { RevealRows } from "../_reveal-rows";
import { ShowWhen } from "../consults/show-when";
import { AddressField, DateField, SelectField, TextAreaField, TextField } from "../_input";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export function ProfileFields({ p, isNew = false }: { p: ProfileView | null; isNew?: boolean }) {
  const lic = p?.licenses ?? [];
  // 종사 업무는 직무기술서(F-11-08)에서 고른다. 예전에 직접 적은 값은 그대로 남겨 두고 고를 수 있게 한다
  const jobOpts = ROSTER_JOBS.map((k) => ({ value: JOBS[k].title, label: JOBS[k].title }));
  if (p?.job && !jobByTitle(p.job)) jobOpts.push({ value: p.job, label: `${p.job} (직무기술서에 없음 — 바꿔 주세요)` });
  const kind = p?.contractKind || "regular";
  const endField = <DateField help="staff.contractEnd" name="contractEnd" defaultValue={p?.contractEnd ?? ""} quick={["nextMonth"]} />;
  return (
    <>
      {/* 짧은 칸은 한 흐름으로 이어 붙여 줄 끝 빈 곳을 줄인다(대표 2026-12-23 "화면 정리정돈"). 계약 끝나는 날은 기간제·단시간일 때만 */}
      <div className="fld-flow">
        <SelectField help="staff.job" name="job" required defaultValue={p?.job ?? ""} placeholder="직무 고르기" options={jobOpts} />
        <DateField help="staff.hiredOn" name="hiredOn" required defaultValue={p?.hiredOn ?? ""} quick={["today"]} />
        <ShowWhen field="contractKind" initial={kind} cases={{ fixed: endField, part: endField }}>
          <SelectField help="staff.contractKind" name="contractKind" required defaultValue={kind} options={opts(CONTRACT_KIND)} />
        </ShowWhen>
        <SelectField help="staff.gender" name="gender" defaultValue={p?.gender ?? ""} placeholder="고르기" options={opts(GENDER)} />
        <DateField help="staff.birth" name="birth" defaultValue={p?.birth ?? ""} quick={[]} />
        <TextField help="staff.phone" name="phone" required defaultValue={p?.phone ?? ""} inputMode="tel" />
        <TextField help="staff.emName" name="emName" defaultValue={p?.emName ?? ""} />
        <TextField help="staff.emRelation" name="emRelation" defaultValue={p?.emRelation ?? ""} suggestions={["배우자", "부", "모", "형제", "자녀", "친척"].map((v) => ({ value: v }))} />
        <TextField help="staff.emPhone" name="emPhone" defaultValue={p?.emPhone ?? ""} inputMode="tel" />
      </div>
      <AddressField help={{ zip: "staff.zip", address: "staff.address", detail: "staff.addressDetail" }} defaults={{ zip: p?.zip, address: p?.address, detail: p?.addressDetail }} />
      <TextAreaField help="staff.career" name="career" defaultValue={p?.career ?? ""} rows={2} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">자격증(최대 3개)</legend>
        <RevealRows filled={lic.length} className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="fld-flow">
            <TextField help="staff.licName" name={`licName${i}`} defaultValue={lic[i]?.name ?? ""} />
            <TextField help="staff.licNo" name={`licNo${i}`} defaultValue={lic[i]?.no ?? ""} />
            <DateField help="staff.licOn" name={`licOn${i}`} defaultValue={lic[i]?.on ?? ""} quick={[]} />
          </div>
        ))}
        </RevealRows>
      </fieldset>
      {!isNew && (
      <details className="rounded-md border border-[var(--line)] p-3" open={!!p?.leftOn}>
        <summary className="cursor-pointer text-sm font-semibold">퇴직 처리</summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <DateField help="staff.leftOn" name="leftOn" defaultValue={p?.leftOn ?? ""} quick={["today"]} />
          <TextField help="staff.leftReason" name="leftReason" defaultValue={p?.leftReason ?? ""} />
        </div>
      </details>
      )}
    </>
  );
}
