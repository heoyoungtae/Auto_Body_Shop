// 개선 제안 칸(제출·고치기 같이 씀)
import { RadioRow, TextAreaField, TextField } from "../_input";

type S = { title: string; area: string | null; problem: string; proposal: string; effect: string | null; redTag?: boolean };

/** zones: 3정5S 구역(설정 › 품질·안전 기준), redTagDays: 불요품 보류 날수(정책값) */
export function SuggestionFields({ s, zones, redTagDays, edit }: { s?: S; zones: string[]; redTagDays: number; /** 고치기: 종류(불요품 여부)는 처음 올릴 때만 */ edit?: boolean }) {
  return (
    <>
      {!edit && <div className="md:col-span-2">
        <RadioRow help="sg.kind" name="kind" defaultValue={s?.redTag ? "redtag" : "idea"} options={[{ value: "idea", label: "개선 제안" }, { value: "redtag", label: `불요품(빨간 딱지, ${redTagDays}일 보류)` }]} />
      </div>}
      <TextField help="sg.title" name="title" required defaultValue={s?.title} />
      <TextField help="sg.area" name="area" defaultValue={s?.area ?? ""} suggestions={zones.map((v) => ({ value: v }))} />
      <div className="md:col-span-2">
        <TextAreaField help="sg.problem" name="problem" required rows={3} defaultValue={s?.problem} />
      </div>
      <div className="md:col-span-2">
        <TextAreaField help="sg.proposal" name="proposal" required rows={3} defaultValue={s?.proposal} />
      </div>
      <div className="md:col-span-2">
        <TextAreaField help="sg.effect" name="effect" rows={2} defaultValue={s?.effect ?? ""} />
      </div>
    </>
  );
}
