ALTER TABLE "ro_damage" ADD COLUMN "paint_scope" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "ro_damage" ADD COLUMN "inner_panel" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ro_damage" ADD COLUMN "with_detach" boolean DEFAULT false NOT NULL;