// 설정 › 테크베이 › 동기화 시간(대표 2026-12-11 "상호 동기화 시간 기준은 설정에서", "자원을 낭비하지 않도록 바뀐 것만").
// 상품화 앱·관제를 읽는 간격을 한곳에: 근무 시간·쉬는 시간, 한 번에 읽는 주문 수, 실패하면 간격 늘리기. 줄마다 마지막·다음 읽은 시각.
import { seoulDateTime } from "@/modules/platform/time";
import type { FastSide } from "@/modules/partner/fast-sync";
import { FAST_LIMIT, nextAt, slowed, SYNC_KINDS, SYNC_LABEL, SYNC_MAX, SYNC_MIN, paceNow, type SyncKind, type SyncTiming } from "@/modules/partner/sync-timing-rules";
import { AssistForm } from "../../_assist";
import { BareNumber, NumberField, RadioRow, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, Card } from "../../_ui";
import { syncAction } from "./actions";

export type SyncInfo = {
  t: SyncTiming;
  work: boolean;
  /** 출퇴근 기록으로 본 근무 중(true 남은 사람 있음, false 모두 퇴근, null 오늘 기록 없음 → 시각으로) */
  punched: boolean | null;
  /** 빠른 확인 상태(서버 메모리) */
  fast: { rsc: FastSide; sp: FastSide };
  now: string;
  sp: { connected: boolean; last: string | null; ok: string | null; fails: number };
  rsc: { on: boolean; last: string | null; ok: string | null; fails: number };
  /** 점검 ⑧에서 옮겨 온 줄(새 주문 감시·차량 정보 채우기·배치도 알림): 켜졌나·마지막으로 읽은 때 */
  more: Partial<Record<SyncKind, { on: boolean; last: string | null; ok: string | null; fails: number }>>;
};

const KINDS = SYNC_KINDS;
const t2 = (iso: string | null | undefined) => (iso ? seoulDateTime(iso).slice(5, 16) : "—");
const every = (m: number) => (m <= 0 ? "안 읽음" : `${m}분마다`);

export function SyncCard({ info, canEdit }: { info: SyncInfo; canEdit: boolean }) {
  const { t, work } = info;
  const now = new Date(info.now);
  const row = (k: SyncKind) => {
    const extra = info.more[k];
    const src = extra ?? (k === "rsc" ? info.rsc : info.sp);
    const live = extra ? extra.on : k === "rsc" ? info.rsc.on : info.sp.connected;
    const m = slowed(t, paceNow(t, k, work), src.fails);
    // 결과보고서 다시 읽기는 주문 상태 읽기 때 함께 한다
    const nx = !live ? null : k === "spDetail" ? null : nextAt(t, k, work, src.last, src.fails, now);
    return { k, live, m, slow: m !== paceNow(t, k, work), last: k === "spDetail" ? null : src.ok, next: nx };
  };
  const box = (k: SyncKind, w: "work" | "off") =>
    canEdit ? (
      <BareNumber help={w === "work" ? "sync.work" : "sync.off"} name={`${k}.${w}`} label={`${SYNC_LABEL[k]} ${w === "work" ? "근무 시간" : "쉬는 시간"} 간격(분)`} min={0} max={SYNC_MAX} required defaultValue={t[k][w]} unit="분" />
    ) : (
      every(t[k][w])
    );
  const body = (
    <>
      <table className="mb-2 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-[var(--muted)]">
            <th className="py-1 font-normal">무엇</th>
            <th className="font-normal">근무 시간</th>
            <th className="font-normal">쉬는 시간</th>
            <th className="font-normal">마지막으로 읽음</th>
            <th className="font-normal">다음</th>
          </tr>
        </thead>
        <tbody>
          {KINDS.map(row).map((r) => (
            <tr key={r.k} className="border-t border-[var(--line)]">
              <td className="py-1">{SYNC_LABEL[r.k]}</td>
              <td>{box(r.k, "work")}</td>
              <td>{box(r.k, "off")}</td>
              <td>{!r.live ? <span className="text-[var(--muted)]">{info.more[r.k] ? "꺼짐" : "연결 안 됨"}</span> : r.k === "spDetail" ? "바뀐 주문 + 간격마다" : t2(r.last)}</td>
              <td>
                {!r.live ? "—" : r.k === "spDetail" ? "상태 읽을 때 함께" : r.next ? t2(r.next.toISOString()) : "안 읽음"}
                {r.live && r.slow && (
                  <span className="ml-1">
                    <Badge tone="warn">실패로 늘림 {r.m}분</Badge>
                  </span>
                )}
              </td>
            </tr>
          ))}
          {(["rsc", "sp"] as const).map((k) => {
            const f = info.fast[k];
            const base = t.fast[k];
            return (
              <tr key={`fast-${k}`} className="border-t border-[var(--line)]">
                <td className="py-1">{k === "rsc" ? "관제 빠른 확인(작업 보드)" : "상품화 빠른 확인(단계별 건수)"}</td>
                <td>
                  {canEdit ? (
                    <BareNumber help={k === "rsc" ? "sync.fastRsc" : "sync.fastSp"} name={`fast.${k}`} label={`${k === "rsc" ? "관제" : "상품화"} 빠른 확인 간격(초)`} min={0} max={FAST_LIMIT[k][1]} required defaultValue={base} unit="초" />
                  ) : base > 0 ? (
                    `${base}초마다`
                  ) : (
                    "끔"
                  )}
                </td>
                <td className="text-[var(--muted)]">안 함</td>
                <td>{t2(f.lastOk)}</td>
                <td className="text-xs">
                  {f.why ?? (base > 0 ? "확인 중" : "끔")} · 이번 시간 {f.hour.n}/{t.fast.hour}번
                  {f.lastHit && <> · 바뀜 읽음 {t2(f.lastHit)}</>}
                  {f.err && (
                    <span className="ml-1">
                      <Badge tone="warn">{f.err}</Badge>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          <tr className="border-t border-[var(--line)] text-[var(--muted)]">
            <td className="py-1">결과보고서 → 상품화 보내기</td>
            <td colSpan={4}>저장한 것·넣은 사진, 1분 안에</td>
          </tr>
          <tr className="border-t border-[var(--line)] text-[var(--muted)]">
            <td className="py-1">관제 보내기(시작·끝·대기)</td>
            <td colSpan={4}>누른 즉시</td>
          </tr>
        </tbody>
      </table>
    </>
  );
  return (
    <Card title="동기화 시간" help={{ kind: "panel", id: "set.syncTiming" }}>
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        <Badge tone={work ? "ok" : "neutral"}>{work ? "지금 근무 시간" : "지금 쉬는 시간"}</Badge>
        {info.punched === true ? "출근해 있는 사람이 있음(모두 퇴근할 때까지 근무 시간)" : info.punched === false ? "오늘 나온 사람 모두 퇴근" : `오늘 출퇴근 기록 없음 → 영업일 ${t.from}~${t.to}`} · 0은 그 시간엔 안 읽음, 그 밖엔 {SYNC_MIN}분 이상
      </p>
      {canEdit ? (
        <AssistForm id="sync-timing" action={syncAction} className="space-y-2 text-sm">
          {body}
          <div className="flex flex-wrap items-end gap-3">
            <TextField help="sync.from" name="from" type="time" required defaultValue={t.from} />
            <TextField help="sync.to" name="to" type="time" required defaultValue={t.to} />
            <NumberField help="sync.batch" name="batch" unit="건" min={5} max={200} required defaultValue={t.batch} />
            <NumberField help="sync.again" name="again" unit="분" min={0} max={SYNC_MAX} required defaultValue={t.again} />
            <NumberField help="sync.fastHour" name="fast.hour" unit="번" min={FAST_LIMIT.hour[0]} max={FAST_LIMIT.hour[1]} required defaultValue={t.fast.hour} />
            <RadioRow
              help="sync.slow"
              name="slow"
              defaultValue={t.slow ? "1" : "0"}
              options={[
                { value: "1", label: "늘림" },
                { value: "0", label: "그대로" },
              ]}
            />
          </div>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        body
      )}
    </Card>
  );
}
