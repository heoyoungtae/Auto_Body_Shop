-- 차량 색상 코드 표(대표 2026-12-18 "차량에 저장되는 컬러코드를 따로 테이블을 만들고 차량에는 그 코드를 불러와 저장").
-- 한 줄 = 제조사 + 색상 코드. 같은 코드를 여러 차종이 쓴다(vehicle_color_model, 대표 같은 날 "여러 차종이 해당될 수 있으니").
-- 관제에서 받은 도장 정보(색 이름·코트·광·색 종류·색 계열)도 이 줄에 둔다(대표 같은 날).
-- 차량의 예전 색 칸(color_code·color_name·color_hex·coat·gloss·color_kind)은 이전 버전 되돌리기 때문에 지우지 않고 남긴다(더는 쓰지 않음).
CREATE TABLE "vehicle_color" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "maker" text,
  "code" text,
  "name" text,
  "hex" jsonb,
  "coat" integer,
  "gloss" text,
  "kind" text,
  "family" text,
  "rsc_raw" jsonb,
  "rsc_at" timestamp with time zone,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "vehicle_color_code_idx" ON "vehicle_color" ("code");
--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_color_maker_code_uq" ON "vehicle_color" (coalesce("maker", ''), "code") WHERE "code" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "vehicle_color_model" (
  "color_id" uuid NOT NULL REFERENCES "vehicle_color"("id") ON DELETE CASCADE,
  "model" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_color_model_uq" ON "vehicle_color_model" ("color_id", "model");
--> statement-breakpoint
CREATE INDEX "vehicle_color_model_idx" ON "vehicle_color_model" ("model");
--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN "color_id" uuid;
--> statement-breakpoint
-- 코드 있는 차: 제조사+코드마다 한 줄. 값이 여러 차에 다르면 가장 최근에 고친 차의 값
INSERT INTO "vehicle_color" ("maker", "code", "name", "hex", "coat", "gloss", "kind")
SELECT s.maker, s.code,
  (array_agg(s.name ORDER BY s.updated_at DESC) FILTER (WHERE s.name IS NOT NULL))[1],
  (array_agg(s.hex ORDER BY s.updated_at DESC) FILTER (WHERE s.hex IS NOT NULL))[1],
  (array_agg(s.coat ORDER BY s.updated_at DESC) FILTER (WHERE s.coat IS NOT NULL))[1],
  (array_agg(s.gloss ORDER BY s.updated_at DESC) FILTER (WHERE s.gloss IS NOT NULL))[1],
  (array_agg(s.kind ORDER BY s.updated_at DESC) FILTER (WHERE s.kind IS NOT NULL))[1]
FROM (
  SELECT nullif(btrim(v."maker"), '') AS maker, upper(btrim(v."color_code")) AS code,
    nullif(btrim(v."color_name"), '') AS name,
    CASE WHEN jsonb_typeof(v."color_hex") = 'array' AND jsonb_array_length(v."color_hex") > 0 THEN v."color_hex" END AS hex,
    v."coat" AS coat, v."gloss" AS gloss, v."color_kind" AS kind, v."updated_at"
  FROM "vehicle" v
  WHERE coalesce(btrim(v."color_code"), '') <> ''
) s
GROUP BY s.maker, s.code;
--> statement-breakpoint
UPDATE "vehicle" v SET "color_id" = c."id"
FROM "vehicle_color" c
WHERE coalesce(btrim(v."color_code"), '') <> ''
  AND c."code" = upper(btrim(v."color_code"))
  AND coalesce(c."maker", '') = coalesce(nullif(btrim(v."maker"), ''), '');
--> statement-breakpoint
-- 코드 모르는 차인데 색 정보가 있으면 그 차 전용 줄(코드 없음)
UPDATE "vehicle" SET "color_id" = gen_random_uuid()
WHERE "color_id" IS NULL AND coalesce(btrim("color_code"), '') = ''
  AND (coalesce(btrim("color_name"), '') <> '' OR "coat" IS NOT NULL OR "gloss" IS NOT NULL OR "color_kind" IS NOT NULL
    OR (jsonb_typeof("color_hex") = 'array' AND jsonb_array_length("color_hex") > 0));
--> statement-breakpoint
INSERT INTO "vehicle_color" ("id", "maker", "code", "name", "hex", "coat", "gloss", "kind")
SELECT v."color_id", nullif(btrim(v."maker"), ''), NULL, nullif(btrim(v."color_name"), ''),
  CASE WHEN jsonb_typeof(v."color_hex") = 'array' AND jsonb_array_length(v."color_hex") > 0 THEN v."color_hex" END,
  v."coat", v."gloss", v."color_kind"
FROM "vehicle" v
WHERE v."color_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "vehicle_color" c WHERE c."id" = v."color_id");
--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_color_id_fk" FOREIGN KEY ("color_id") REFERENCES "vehicle_color"("id");
--> statement-breakpoint
CREATE INDEX "vehicle_color_id_idx" ON "vehicle" ("color_id");
--> statement-breakpoint
-- 코드를 쓰는 차종
INSERT INTO "vehicle_color_model" ("color_id", "model")
SELECT DISTINCT v."color_id", btrim(v."model")
FROM "vehicle" v JOIN "vehicle_color" c ON c."id" = v."color_id"
WHERE c."code" IS NOT NULL AND coalesce(btrim(v."model"), '') <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER "vehicle_color_live" AFTER INSERT OR UPDATE OR DELETE ON "vehicle_color" FOR EACH ROW EXECUTE FUNCTION live_notify_any();
