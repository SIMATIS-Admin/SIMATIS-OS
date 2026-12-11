CREATE TABLE "plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"libelle" text,
	"contenu" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plans_action" ADD COLUMN "origine_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "plan_versions" ADD CONSTRAINT "plan_versions_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_versions" ADD CONSTRAINT "plan_versions_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_versions_instance_idx" ON "plan_versions" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_versions_plan_numero_idx" ON "plan_versions" USING btree ("plan_id","numero");--> statement-breakpoint
ALTER TABLE "plans_action" ADD CONSTRAINT "plans_action_origine_plan_id_plans_action_id_fk" FOREIGN KEY ("origine_plan_id") REFERENCES "public"."plans_action"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "plan_versions_instance_isolation" ON "plan_versions" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);