CREATE TABLE "plan_indicateurs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"libelle" text NOT NULL,
	"mesure" text NOT NULL,
	"unite" text DEFAULT 'nombre' NOT NULL,
	"frequence" text DEFAULT 'mois' NOT NULL,
	"sens" text DEFAULT 'hausse' NOT NULL,
	"cible" double precision,
	"valeur_depart" double precision,
	"debut" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_indicateurs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_releves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"indicateur_id" uuid NOT NULL,
	"periode" date NOT NULL,
	"valeur" double precision NOT NULL,
	"origine" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_releves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_indicateurs" ADD CONSTRAINT "plan_indicateurs_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_indicateurs" ADD CONSTRAINT "plan_indicateurs_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_releves" ADD CONSTRAINT "plan_releves_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_releves" ADD CONSTRAINT "plan_releves_indicateur_id_plan_indicateurs_id_fk" FOREIGN KEY ("indicateur_id") REFERENCES "public"."plan_indicateurs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_indicateurs_instance_idx" ON "plan_indicateurs" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_indicateurs_plan_idx" ON "plan_indicateurs" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE INDEX "plan_releves_instance_idx" ON "plan_releves" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_releves_periode_idx" ON "plan_releves" USING btree ("indicateur_id","periode");--> statement-breakpoint
CREATE POLICY "plan_indicateurs_instance_isolation" ON "plan_indicateurs" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_releves_instance_isolation" ON "plan_releves" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);