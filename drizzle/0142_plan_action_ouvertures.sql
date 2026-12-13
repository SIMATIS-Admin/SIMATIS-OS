CREATE TABLE "plan_ouvertures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"acteur_id" uuid NOT NULL,
	"cible" text NOT NULL,
	"cible_id" uuid,
	"niveau" text DEFAULT 'detail' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_ouvertures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_ouvertures" ADD CONSTRAINT "plan_ouvertures_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_ouvertures" ADD CONSTRAINT "plan_ouvertures_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_ouvertures" ADD CONSTRAINT "plan_ouvertures_acteur_id_plan_acteurs_id_fk" FOREIGN KEY ("acteur_id") REFERENCES "public"."plan_acteurs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_ouvertures_instance_idx" ON "plan_ouvertures" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_ouvertures_plan_idx" ON "plan_ouvertures" USING btree ("plan_id");--> statement-breakpoint
CREATE POLICY "plan_ouvertures_instance_isolation" ON "plan_ouvertures" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);