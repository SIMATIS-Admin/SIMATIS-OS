CREATE TABLE "plan_acces_externes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"acteur_id" uuid NOT NULL,
	"jeton_hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"revoque_le" timestamp with time zone,
	"publie_le" timestamp with time zone,
	"contenu_hash" text,
	"etat" text DEFAULT 'jamais' NOT NULL,
	"erreur" text
);
--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_retours_externes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acces_id" uuid NOT NULL,
	"id_site" text NOT NULL,
	"type" text NOT NULL,
	"contenu" jsonb NOT NULL,
	"resultat" text NOT NULL,
	"detail" text,
	"proposition_id" uuid,
	"recu_le" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_retours_externes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ADD CONSTRAINT "plan_acces_externes_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ADD CONSTRAINT "plan_acces_externes_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ADD CONSTRAINT "plan_acces_externes_acteur_id_plan_acteurs_id_fk" FOREIGN KEY ("acteur_id") REFERENCES "public"."plan_acteurs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_retours_externes" ADD CONSTRAINT "plan_retours_externes_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_retours_externes" ADD CONSTRAINT "plan_retours_externes_acces_id_plan_acces_externes_id_fk" FOREIGN KEY ("acces_id") REFERENCES "public"."plan_acces_externes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_acces_externes_instance_idx" ON "plan_acces_externes" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_acces_externes_plan_idx" ON "plan_acces_externes" USING btree ("plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_acces_externes_jeton_idx" ON "plan_acces_externes" USING btree ("jeton_hash");--> statement-breakpoint
CREATE INDEX "plan_retours_externes_instance_idx" ON "plan_retours_externes" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_retours_externes_site_idx" ON "plan_retours_externes" USING btree ("acces_id","id_site");--> statement-breakpoint
CREATE POLICY "plan_acces_externes_instance_isolation" ON "plan_acces_externes" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_retours_externes_instance_isolation" ON "plan_retours_externes" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);