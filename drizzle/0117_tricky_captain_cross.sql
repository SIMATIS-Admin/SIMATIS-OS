CREATE TABLE "marketing_demandes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"semaine" date,
	"plan" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketing_demandes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"statut" text NOT NULL,
	"contenu" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketing_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"jour" date NOT NULL,
	"theme" text DEFAULT '' NOT NULL,
	"texte" text NOT NULL,
	"visuel" jsonb,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"a_verifier" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matiere" text DEFAULT '' NOT NULL,
	"origine" text NOT NULL,
	"modifiee" boolean DEFAULT false NOT NULL,
	"publiee_le" timestamp with time zone,
	"retouche" jsonb
);
--> statement-breakpoint
ALTER TABLE "marketing_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_demandes" ADD CONSTRAINT "marketing_demandes_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_plans" ADD CONSTRAINT "marketing_plans_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_publications" ADD CONSTRAINT "marketing_publications_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_demandes_instance_idx" ON "marketing_demandes" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_plans_statut_idx" ON "marketing_plans" USING btree ("instance_id","statut");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_publications_jour_idx" ON "marketing_publications" USING btree ("instance_id","jour");--> statement-breakpoint
CREATE POLICY "marketing_demandes_instance_isolation" ON "marketing_demandes" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "marketing_plans_instance_isolation" ON "marketing_plans" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "marketing_publications_instance_isolation" ON "marketing_publications" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);