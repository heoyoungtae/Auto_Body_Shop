-- 차종 표 2단계(대표 2026-12-21 '진행'):
-- ① 차량에 이은 차종 줄의 차형·국산수입을 옮겨 둔다(차량 칸을 비워 두면 이 값을 씀). 값은 앱이 짝지을 때·10분마다 채운다.
-- ② 부품 맞는 차종 줄에 차종·부분변경 짝. 지난 줄은 앱이 그 부품을 실제로 쓴 차의 짝으로 채운다(customer/models.ts linkFitModels).
ALTER TABLE "vehicle" ADD COLUMN "model_body" text;
--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "model_origin" text;
--> statement-breakpoint
ALTER TABLE "stock_item_fit" ADD COLUMN "model_id" uuid REFERENCES "vehicle_model"("id");
--> statement-breakpoint
ALTER TABLE "stock_item_fit" ADD COLUMN "fl_id" uuid REFERENCES "vehicle_model_fl"("id");
--> statement-breakpoint
CREATE INDEX "stock_item_fit_fl_idx" ON "stock_item_fit" ("fl_id");
