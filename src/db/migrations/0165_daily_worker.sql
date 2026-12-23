-- 일용근로자 등록·근무 기록(대표 2026-12-23 '추천대로 진행')
CREATE TABLE IF NOT EXISTS "daily_worker" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "phone_enc" text,
  "rrn_enc" text,
  "address_enc" text,
  "bank_enc" text,
  "hired_on" text,
  "job" text DEFAULT '작업 보조' NOT NULL,
  "job_code" text,
  "pay_type" text DEFAULT 'daily' NOT NULL,
  "pay_amount" integer DEFAULT 0 NOT NULL,
  "work_start" text DEFAULT '09:00' NOT NULL,
  "work_end" text DEFAULT '18:00' NOT NULL,
  "break_start" text DEFAULT '12:00',
  "break_end" text DEFAULT '13:00',
  "helps" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "note" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "daily_work" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "worker_id" uuid NOT NULL REFERENCES "daily_worker"("id"),
  "work_date" text NOT NULL,
  "work_start" text NOT NULL,
  "work_end" text NOT NULL,
  "break_minutes" integer DEFAULT 0 NOT NULL,
  "minutes" integer NOT NULL,
  "sched_minutes" integer NOT NULL,
  "helps" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "pay_type" text NOT NULL,
  "pay_amount" integer NOT NULL,
  "base_pay" integer DEFAULT 0 NOT NULL,
  "ot_minutes" integer DEFAULT 0 NOT NULL,
  "ot_pay" integer DEFAULT 0 NOT NULL,
  "gross" integer DEFAULT 0 NOT NULL,
  "ins_employment" integer DEFAULT 0 NOT NULL,
  "ins_by_company" boolean DEFAULT false NOT NULL,
  "taxable" integer DEFAULT 0 NOT NULL,
  "income_tax" integer DEFAULT 0 NOT NULL,
  "local_tax" integer DEFAULT 0 NOT NULL,
  "net" integer DEFAULT 0 NOT NULL,
  "legal5" boolean DEFAULT true NOT NULL,
  "note" text,
  "paid_at" timestamp with time zone,
  "paid_by" uuid REFERENCES "app_user"("id"),
  "created_by" uuid REFERENCES "app_user"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "daily_work_uq" ON "daily_work" ("worker_id", "work_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "daily_work_date_idx" ON "daily_work" ("work_date");
--> statement-breakpoint
CREATE TRIGGER "daily_worker_live" AFTER INSERT OR UPDATE OR DELETE ON "daily_worker" FOR EACH ROW EXECUTE FUNCTION live_notify_any();
--> statement-breakpoint
CREATE TRIGGER "daily_work_live" AFTER INSERT OR UPDATE OR DELETE ON "daily_work" FOR EACH ROW EXECUTE FUNCTION live_notify_any();
