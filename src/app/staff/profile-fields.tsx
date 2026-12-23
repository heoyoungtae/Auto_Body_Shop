// 근로자 명부 칸(직원 등록·명부 고치기가 같이 쓴다)
import type { ProfileView } from "@/modules/staff/service";
import { CONTRACT_KIND, GENDER } from "@/modules/staff/rules";
import { JOBS, ROSTER_JOBS, jobByTitle } from "@/modules/staff/job-rules";
import { RevealRows } from "../_reveal-rows";
import { ShowWhen } from "../consults/show-when";
import { AddressField, DateField, FieldGroup, InlineDate, InlineText, SelectField, TextAreaField, TextField } from "../_input";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export function ProfileFields({ p, isNew = false }: { p: ProfileView | null; isNew?: boolean }) {
  const lic = p?.licenses ?? [];
  // 종사 업무는 직무기술서(F-11-08)에서 고른다. 예전에 직접 적은 값은 그대로 남겨 두고 고를 수 있게 한다
  const jobOpts = ROSTER_JOBS.map((k) => ({ value: JOBS[k].title, label: JOBS[k].title }));
  if (p?.job && !jobByTitle(p.job)) jobOpts.push({ value: p.job, label: `${p.job} (직무기술서에 없음 — 바꿔 주세요)` });
  const kind = p?.contractKind || "regular";
  const endField = <DateField help="staff.contractEnd" name="contractEnd" defaultValue={p?.contractEnd ?? ""} inlineDay />;
  return (
    <>
      {/* 양식 표처럼 열을 맞춘다(대표 2026-12-23 "날짜·비상연락·자격증 정리정돈이 제대로 안 됐다"):
          짧은 칸은 같은 폭 칸에 한 줄씩, 날짜는 빠른 단추 없이 한 줄, 비상연락처·자격증은 한 상자에 한 줄, 주소·이력은 줄 전체 */}
      <div className="fld-flow fld-grid">
        <SelectField help="staff.job" name="job" required defaultValue={p?.job ?? ""} placeholder="직무 고르기" options={jobOpts} />
        <DateField help="staff.hiredOn" name="hiredOn" required defaultValue={p?.hiredOn ?? ""} inlineDay />
        <ShowWhen field="contractKind" initial={kind} cases={{ fixed: endField, part: endField }}>
          <SelectField help="staff.contractKind" name="contractKind" required defaultValue={kind} options={opts(CONTRACT_KIND)} />
        </ShowWhen>
        <SelectField help="staff.gender" name="gender" defaultValue={p?.gender ?? ""} placeholder="고르기" options={opts(GENDER)} />
        <DateField help="staff.birth" name="birth" defaultValue={p?.birth ?? ""} inlineDay />
        <TextField help="staff.phone" name="phone" required defaultValue={p?.phone ?? ""} inputMode="tel" />
        <FieldGroup label="비상연락처">
          <InlineText big help="staff.emName" name="emName" label="이름" defaultValue={p?.emName ?? ""} width="w-32" />
          <InlineText big help="staff.emRelation" name="emRelation" label="관계" defaultValue={p?.emRelation ?? ""} width="w-28" suggestions={["배우자", "부", "모", "형제", "자녀", "친척"].map((v) => ({ value: v }))} />
          <InlineText big help="staff.emPhone" name="emPhone" label="번호" defaultValue={p?.emPhone ?? ""} width="w-44" inputMode="tel" />
        </FieldGroup>
        <div className="fld-span">
          <AddressField help={{ zip: "staff.zip", address: "staff.address", detail: "staff.addressDetail" }} defaults={{ zip: p?.zip, address: p?.address, detail: p?.addressDetail }} />
        </div>
        <div className="fld-span">
          <TextAreaField help="staff.career" name="career" defaultValue={p?.career ?? ""} rows={2} />
        </div>
        <div className="fld-span">
          <RevealRows filled={lic.length} className="w-full space-y-2">
            {[0, 1, 2].map((i) => (
              <FieldGroup key={i} label={`자격증 ${i + 1}`} bodyClass="flex flex-wrap items-center gap-x-4 gap-y-2 md:grid md:grid-cols-[minmax(0,1fr)_auto_auto]">
                <InlineText big help="staff.licName" name={`licName${i}`} label="이름" defaultValue={lic[i]?.name ?? ""} grow />
                <InlineText big help="staff.licNo" name={`licNo${i}`} label="번호" defaultValue={lic[i]?.no ?? ""} width="w-36" />
                <InlineDate big help="staff.licOn" name={`licOn${i}`} label="취득일" defaultValue={lic[i]?.on ?? ""} />
              </FieldGroup>
            ))}
          </RevealRows>
        </div>
      </div>
      {!isNew && (
      <details className="rounded-md border border-[var(--line)] p-3" open={!!p?.leftOn}>
        <summary className="cursor-pointer text-sm font-semibold">퇴직 처리</summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <DateField help="staff.leftOn" name="leftOn" defaultValue={p?.leftOn ?? ""} inlineDay />
          <TextField help="staff.leftReason" name="leftReason" defaultValue={p?.leftReason ?? ""} />
        </div>
      </details>
      )}
    </>
  );
}
