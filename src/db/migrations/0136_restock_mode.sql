-- 도료·소모품은 '새 입고 때 다 씀'(대표 2026-12-16: 새로 입고되는 날 앞서 남은 양을 다 쓴 것으로 본다. 사용 기록·실사 없음).
-- 1) 닳아서 갈아 끼우는 것(비트·날·사포·패드…)·테이프·비닐은 소모품(대표 같은 날). 거래보고 엑셀로 '공구'(설비·공구 계정)로 들어간 품목 중
--    품명에 소모품 낱말이 있으면 작업 소모품 계정(구분 처음 값)으로 옮긴다. 이미 낸 지출·매입 기록의 계정은 그대로 둔다.
UPDATE "stock_item"
SET "exp_category" = NULL, "track_mode" = 'restock', "updated_at" = now()
WHERE "kind" = 'consumable'
  AND "exp_category" = 'equipment'
  AND "name" ~* '비트|날|연마|샌딩|디스크|패드|사포|페파|페이퍼|숫돌|휠|브러시|솔|필터|스펀지|걸레|장갑|마스킹|테이프|테잎|비닐|본드|접착|실리콘|언더코팅|스프레이|WD|그립|핀|피스|볼트|너트|와샤|와셔|케이블타이|리벳|클립';
--> statement-breakpoint
-- 2) 도료·소모품(공구로 넣은 것 빼고)은 모두 '새 입고 때 다 씀'. 지금 남은 수량은 그대로 두고, 다음 입고 때 사용으로 빠진다
UPDATE "stock_item"
SET "track_mode" = 'restock', "safety_qty" = 0, "updated_at" = now()
WHERE "kind" IN ('paint', 'consumable')
  AND COALESCE("exp_category", '') <> 'equipment'
  AND "track_mode" <> 'restock';
