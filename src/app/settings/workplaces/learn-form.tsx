import type { FloorLearn } from "@/modules/dashboard/floor-learn";
import { seoulDateTime } from "@/modules/platform/time";
import { SubmitButton } from "../../_submit";
import { learnAction } from "./actions";

/** 관제 지난 기록 읽기 단추(읽기만, 1~2분) */
export function LearnForm({ back, learn }: { back: string; learn: FloorLearn | null }) {
  return (
    <form action={learnAction} className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
      <input type="hidden" name="back" value={back} />
      <SubmitButton variant="secondary">관제 지난 기록 읽기</SubmitButton>
      <span>{learn ? `${seoulDateTime(learn.at)} 읽음 · 차 ${learn.cars}대 · 작업 ${learn.tasks}건` : "아직 안 읽음 · 읽으면 방마다 실제로 한 작업으로 종류를 맞춥니다"}</span>
    </form>
  );
}
