// 설정 › 테크베이 › 관제시스템 › 관제 따라 공정 진행(대표 2026-12-05): 켜고 끄기, 읽는 간격, 백업(못 읽으면 자동 배정으로 돌아가는 시간),
// 관제 작업 → 우리 공정 대응표, 관제 작업자 이름 → 직원 연결, 결과보고서 사진 받기.
import Link from "@/app/_link";
import type { rscFollowInfo } from "@/modules/partner/rsc-follow";
import { seoulDateTime } from "@/modules/platform/time";
import { PROCESSES } from "@/modules/repair/work-rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, Card } from "../../_ui";
import { rscAction } from "./actions";

type Info = Awaited<ReturnType<typeof rscFollowInfo>>;
const ONOFF = [
  { value: "1", label: "켬" },
  { value: "0", label: "끔" },
];
const PROCS = Object.entries(PROCESSES)
  .filter(([k]) => k !== "rework")
  .map(([k, v]) => ({ value: k, label: v.label }));
const FIX_TO = [
  { value: "plant_manager", label: "공장장" },
  { value: "owner", label: "대표" },
];
const label = (k: string) => PROCESSES[k as keyof typeof PROCESSES]?.label ?? k;

export function RscFollowCard({ info, canEdit }: { info: Info; canEdit: boolean }) {
  const o = info.opts;
  const st = info.state;
  const failing = (st.fails ?? 0) >= 2;
  const tasks = Object.keys(o.map);
  const unmapped = PROCS.filter((p) => !Object.values(o.map).some((ps) => ps.includes(p.value))).map((p) => p.label);
  return (
    <Card title="관제 따라 공정 진행" help={{ kind: "panel", id: "set.rscFollow" }}>
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        <Badge tone={!o.on ? "neutral" : failing ? "warn" : "ok"}>{!o.on ? "끔" : failing ? "못 읽음" : "따라가는 중"}</Badge>
        {st.lastOk ? `마지막으로 읽은 때 ${seoulDateTime(st.lastOk)}` : "아직 읽지 않음"} · 쌓인 관제 기록 {info.logs}건
      </p>
      {failing && st.lastError && <p className="mb-2 text-xs text-[var(--danger)]">{st.lastError.slice(25)}</p>}
      <p className="mb-2 text-xs text-[var(--muted)]">
        관제의 파츠·작업(칸이 있고 없음)은 관제를 따르고, 시작·끝·작업자는 우리 앱이 기준입니다(아래 '우리 앱 기준'). 대응하는 관제 작업이 없는 공정({unmapped.join("·") || "없음"})은 차례상 다음 관제 작업이 끝날 때 함께 끝납니다.
      </p>
      <p className="mb-2 text-xs text-[var(--muted)]">
        읽는 간격은{" "}
        <Link href="/settings/techbay?tab=sync" className="text-[var(--accent)] hover:underline">
          동기화 시간
        </Link>{" "}
        탭에서 정합니다.
      </p>
      {canEdit ? (
        <AssistForm id="rsc-follow" action={rscAction} className="space-y-2 text-sm">
          <input type="hidden" name="intent" value="follow" />
          <RadioRow help="rsc.followOn" name="on" options={ONOFF} defaultValue={o.on ? "1" : "0"} />
          <div className="flex flex-wrap gap-3">
            <NumberField help="rsc.followFallback" name="fallbackHours" unit="시간" min={1} max={24} required defaultValue={o.fallbackHours} />
          </div>
          <div className="rounded-md border border-[var(--line)] p-2">
            <p className="mb-1 text-xs font-semibold">우리 앱 기준</p>
            <RadioRow help="rsc.appBasis" name="appBasis" options={ONOFF} defaultValue={o.appBasis ? "1" : "0"} />
            <RadioRow help="rsc.fillDone" name="fillDone" options={ONOFF} defaultValue={o.fillDone ? "1" : "0"} />
            <RadioRow help="rsc.skipAuto" name="skipAuto" options={ONOFF} defaultValue={o.skipAuto ? "1" : "0"} />
            <RadioRow help="rsc.fixAhead" name="fixAhead" options={ONOFF} defaultValue={o.fixAhead ? "1" : "0"} />
            <CheckGroup help="rsc.fixTo" name="fixTo" options={FIX_TO} defaultChecked={o.fixTo} />
          </div>
          <RadioRow help="rsc.followPhotos" name="photos" options={ONOFF} defaultValue={o.photos ? "1" : "0"} />
          <div className="flex flex-wrap gap-3">
            <NumberField help="rsc.photoKeepMonths" name="photoKeepMonths" unit="개월" min={0} max={24} required defaultValue={o.photoKeepMonths} />
            <NumberField help="rsc.photoEdge" name="photoEdge" unit="칸" min={1200} max={4000} required defaultValue={o.photoEdge} />
            <NumberField help="rsc.photoMargin" name="photoMargin" unit="분" min={0} max={120} required defaultValue={o.photoMargin} />
            <NumberField help="rsc.photoBurst" name="photoBurst" unit="분" min={0} max={30} required defaultValue={o.photoBurst} />
            <NumberField help="rsc.photoBefore" name="photoBefore" unit="분" min={0} max={60} required defaultValue={o.photoBefore} />
            <NumberField help="rsc.photoAfter" name="photoAfter" unit="분" min={0} max={180} required defaultValue={o.photoAfter} />
          </div>
          <details className="rounded-md border border-[var(--line)]" open>
            <summary className="cursor-pointer px-3 py-1.5 text-xs text-[var(--accent)]">관제 작업 → 우리 공정</summary>
            <div className="space-y-2 border-t border-[var(--line)] p-2">
              {tasks.map((t) => (
                <div key={t}>
                  <input type="hidden" name="tasks" value={t} />
                  <CheckGroup help="rsc.followMap" label={`관제 '${t}'`} name={`map:${t}`} options={PROCS} defaultChecked={o.map[t]} />
                </div>
              ))}
              {tasks.length > 0 && <CheckGroup help="rsc.followDrop" name="drop" options={tasks.map((t) => ({ value: t, label: t }))} />}
              <TextField help="rsc.followNewTask" name="newTask" />
              <CheckGroup help="rsc.followMap" label="새 관제 작업의 우리 공정" name="newProcs" options={PROCS} />
            </div>
          </details>
          <details className="rounded-md border border-[var(--line)]">
            <summary className="cursor-pointer px-3 py-1.5 text-xs text-[var(--accent)]">관제 작업자 이름 → 직원({info.workers.length}명)</summary>
            <div className="space-y-2 border-t border-[var(--line)] p-2">
              {!info.workers.length && <p className="text-xs text-[var(--muted)]">관제를 읽으면 작업자 이름이 여기 나옵니다. 이름이 직원 이름과 같으면 따로 연결하지 않아도 됩니다.</p>}
              {info.workers.map((w) => (
                <div key={w}>
                  <input type="hidden" name="workers" value={w} />
                  <SelectField help="rsc.followName" label={`관제 '${w}'`} name={`name:${w}`} defaultValue={o.names[w] ?? ""} placeholder="이름이 같은 직원" options={info.users.map((u) => ({ value: u.id, label: u.name }))} />
                </div>
              ))}
            </div>
          </details>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : null}
      {canEdit && info.restorable > 0 && (
        <details className="mt-3 border-t border-[var(--line)] pt-2 text-xs">
          <summary className="cursor-pointer text-[var(--muted)]">관제 값으로 바뀐 공정 {info.restorable}개 · 원래 값 백업 있음 · 되돌리기</summary>
          <form action={rscAction} className="mt-2 space-y-2">
            <input type="hidden" name="intent" value="restore" />
            <p>관제 따라가기를 끄고, 관제 값으로 바꾼 공정을 모두 우리 앱 원래 값(담당·시작·끝·끝낸 사람·걸린 시간·메모)으로 되돌립니다. 그 때문에 끝났던 작업 지시서는 다시 작업 중이 되고, 최종 검사를 시작하지 않은 수리 건은 작업 중으로 돌아갑니다. 쌓인 관제 기록은 남습니다.</p>
            <SubmitButton variant="danger">관제 반영 되돌리기</SubmitButton>
          </form>
        </details>
      )}
      {!canEdit && (
        <ul className="text-sm">
          <li>
            우리 앱 기준: {o.appBasis ? "켬(진행 중인 차는 관제에서만 바뀐 값을 받지 않음)" : "끔(관제를 따라감)"} · 미리 관제 고치기 {o.fixAhead ? "켬" : "끔(누를 때 맞춤)"} · 상품화 먼저 완료된 주문 빈 칸 관제 값으로 채우기 {o.fillDone ? "켬" : "끔"} · 출고 자동 완료 칸 {o.skipAuto ? "안 채움(관제만 칸은 끝으로 받음)" : "채움"} · 알림 {o.fixTo.map((r) => FIX_TO.find((x) => x.value === r)?.label ?? r).join("·") || "없음"}
          </li>
          <li>따라가기: {o.on ? "켬" : "끔"} · 읽는 간격은 동기화 시간 탭 · {o.fallbackHours}시간 못 읽으면 자동 배정으로</li>
          <li>
            결과보고서 사진 받기: {o.photos ? "켬 · 주문 상태 읽기가 바뀐 것을 찾을 때만" : "끔"} · 원본 {o.photoKeepMonths ? `출고 뒤 ${o.photoKeepMonths}개월 보관 후` : "받을 때 바로"} 긴 쪽 {o.photoEdge}칸으로 줄임 · 첫 작업 시작 뒤 {o.photoBefore}분 안(판금·샌딩·도장 전) 사진은 작업 전 · 작업 끝난 뒤 {o.photoMargin}분까지 찍은 사진은 그 작업 사진 · 올린 사람이 찍고 {o.photoAfter}분 안에 시작한 자기 칸은 그 칸 사진 · 시작~끝 {o.photoBurst}분 안인 관제 시각은 안 씀
          </li>
          {tasks.map((t) => (
            <li key={t}>
              관제 {t} → {o.map[t].map(label).join("·") || "기록만"}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
