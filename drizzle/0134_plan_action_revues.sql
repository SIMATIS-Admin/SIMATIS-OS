CREATE TABLE "plan_revues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"jalon_id" uuid,
	"date" date NOT NULL,
	"statut" text DEFAULT 'preparee' NOT NULL,
	"preparation" jsonb NOT NULL,
	"compte_rendu" text,
	"tenue_le" date
);
--> statement-breakpoint
ALTER TABLE "plan_revues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_revues" ADD CONSTRAINT "plan_revues_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revues" ADD CONSTRAINT "plan_revues_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revues" ADD CONSTRAINT "plan_revues_jalon_id_plan_jalons_id_fk" FOREIGN KEY ("jalon_id") REFERENCES "public"."plan_jalons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_revues_instance_idx" ON "plan_revues" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_revues_plan_idx" ON "plan_revues" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE POLICY "plan_revues_instance_isolation" ON "plan_revues" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);