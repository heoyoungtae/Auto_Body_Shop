// 일용근로자 등록 칸(등록·고치기가 같이 쓴다)
import type { DailyWorkerView } from "@/modules/staff/daily";
import { DAILY_HELPS, DAILY_PAY_TYPES } from "@/modules/staff/daily-rules";
import { TIME_OPTIONS } from "@/modules/staff/leave-rules";
import { CheckGroup, DateField, NumberField, SelectField, TextField } from "../../_input";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export function DailyFields({ w, today }: { w: DailyWorkerView | null; today: string }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-4">
        <TextField help="daily.name" name="name" required defaultValue={w?.name ?? ""} />
        <TextField help="daily.phone" name="phone" required defaultValue={w?.phone ?? ""} inputMode="tel" />
        <TextField help="daily.rrn" name="rrn" required={!w} {...(w?.rrnMasked ? { placeholder: w.rrnMasked } : {})} autoComplete="off" />
        <DateField help="daily.hiredOn" name="hiredOn" required defaultValue={w?.hiredOn || today} quick={["today"]} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField help="daily.payType" name="payType" required defaultValue={w?.payType ?? "daily"} options={opts(DAILY_PAY_TYPES)} />
        <NumberField help="daily.payAmount" name="payAmount" required defaultValue={w?.payAmount ?? null} unit="원" min={1} />
        <SelectField help="daily.workStart" name="workStart" required defaultValue={w?.workStart ?? "09:00"} options={TIME_OPTIONS} />
        <SelectField help="daily.workEnd" name="workEnd" required defaultValue={w?.workEnd ?? "18:00"} options={TIME_OPTIONS} />
        <SelectField help="daily.breakStart" name="breakStart" defaultValue={w ? w.breakStart : "12:00"} placeholder="없음" options={TIME_OPTIONS} />
        <SelectField help="daily.breakEnd" name="breakEnd" defaultValue={w ? w.breakEnd : "13:00"} placeholder="없음" options={TIME_OPTIONS} />
      </div>
      <CheckGroup help="daily.helps" name="helps" options={opts(DAILY_HELPS)} defaultChecked={w?.helps ?? []} />
      <div className="grid gap-3 md:grid-cols-3">
        <TextField help="daily.bank" name="bank" defaultValue={w?.bank?.bank ?? ""} />
        <TextField help="daily.account" name="account" defaultValue={w?.bank?.account ?? ""} inputMode="numeric" />
        <TextField help="daily.holder" name="holder" defaultValue={w?.bank?.holder ?? ""} />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <TextField help="daily.address" name="address" defaultValue={w?.address ?? ""} />
        <TextField help="daily.job" name="job" defaultValue={w?.job ?? "작업 보조"} />
        <TextField help="daily.jobCode" name="jobCode" defaultValue={w?.jobCode ?? ""} />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <DateField help="daily.contractSignedOn" name="contractSignedOn" defaultValue={w?.contractSignedOn ?? ""} quick={["today"]} />
        <CheckGroup help="daily.foreigner" name="foreigner" options={[{ value: "1", label: "외국인" }]} defaultChecked={w?.foreigner ? ["1"] : []} />
        <DateField help="daily.stayCheckedOn" name="stayCheckedOn" defaultValue={w?.stayCheckedOn ?? ""} quick={["today"]} />
      </div>
      <TextField help="daily.note" name="note" defaultValue={w?.note ?? ""} />
    </div>
  );
}
