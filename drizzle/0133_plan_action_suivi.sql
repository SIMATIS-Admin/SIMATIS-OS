CREATE TABLE "plan_historique" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"acteur" text DEFAULT 'marc' NOT NULL,
	"resume" text NOT NULL,
	"raison" text
);
--> statement-breakpoint
ALTER TABLE "plan_historique" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_jalons" ADD COLUMN "atteint_le" date;--> statement-breakpoint
ALTER TABLE "plan_historique" ADD CONSTRAINT "plan_historique_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_historique" ADD CONSTRAINT "plan_historique_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_historique_instance_idx" ON "plan_historique" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_historique_plan_idx" ON "plan_historique" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE POLICY "plan_historique_instance_isolation" ON "plan_historique" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);