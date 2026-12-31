CREATE TABLE "diagnostic_rapport_fichiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"projet_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"word" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "diagnostic_rapport_fichiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "diagnostic_rapport_fichiers" ADD CONSTRAINT "diagnostic_rapport_fichiers_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagnostic_rapport_fichiers" ADD CONSTRAINT "diagnostic_rapport_fichiers_projet_id_diagnostic_projets_id_fk" FOREIGN KEY ("projet_id") REFERENCES "public"."diagnostic_projets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagnostic_rapport_fichiers_instance_idx" ON "diagnostic_rapport_fichiers" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "diagnostic_rapport_fichiers_projet_idx" ON "diagnostic_rapport_fichiers" USING btree ("projet_id");--> statement-breakpoint
CREATE POLICY "diagnostic_rapport_fichiers_instance_isolation" ON "diagnostic_rapport_fichiers" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);