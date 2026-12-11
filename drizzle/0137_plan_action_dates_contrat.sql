CREATE TABLE "plan_dates_contrat" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"date" date NOT NULL,
	"libelle" text NOT NULL,
	"action_id" uuid
);
--> statement-breakpoint
ALTER TABLE "plan_dates_contrat" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_dates_contrat" ADD CONSTRAINT "plan_dates_contrat_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_dates_contrat" ADD CONSTRAINT "plan_dates_contrat_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_dates_contrat" ADD CONSTRAINT "plan_dates_contrat_action_id_plan_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."plan_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_dates_contrat_instance_idx" ON "plan_dates_contrat" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_dates_contrat_plan_idx" ON "plan_dates_contrat" USING btree ("plan_id","date");--> statement-breakpoint
CREATE POLICY "plan_dates_contrat_instance_isolation" ON "plan_dates_contrat" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);