-- 반품 전표(대표 2026-12-17): 입고한 발주서의 물건을 업체에 돌려보내는 전표
CREATE TABLE "purchase_return" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "branch"("id"),
  "doc_no" text NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "purchase_order"("id"),
  "supplier_id" uuid REFERENCES "supplier"("id"),
  "repair_order_id" uuid REFERENCES "repair_order"("id"),
  "status" text DEFAULT 'draft' NOT NULL,
  "reason" text NOT NULL,
  "lines" jsonb NOT NULL,
  "supply_won" integer DEFAULT 0 NOT NULL,
  "total_won" integer DEFAULT 0 NOT NULL,
  "approver_role" text,
  "submitted_at" timestamp with time zone,
  "approved_by" uuid REFERENCES "app_user"("id"),
  "approved_at" timestamp with time zone,
  "back_note" text,
  "sent_at" timestamp with time zone,
  "sent_by" uuid REFERENCES "app_user"("id"),
  "sent_via" text,
  "done_at" timestamp with time zone,
  "done_by" uuid REFERENCES "app_user"("id"),
  "supplier_ref" text,
  "done_on" text,
  "cancel_reason" text,
  "created_by" uuid REFERENCES "app_user"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_no_uq" ON "purchase_return" USING btree ("doc_no");
--> statement-breakpoint
CREATE INDEX "purchase_return_order_idx" ON "purchase_return" USING btree ("order_id");
--> statement-breakpoint
CREATE INDEX "purchase_return_status_idx" ON "purchase_return" USING btree ("status");
--> statement-breakpoint
CREATE TRIGGER "purchase_return_live" AFTER INSERT OR UPDATE OR DELETE ON "purchase_return" FOR EACH ROW EXECUTE FUNCTION live_notify_any();
