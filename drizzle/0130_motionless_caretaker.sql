CREATE TABLE "cockpit_jours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"jour" date NOT NULL,
	"mandat_choisi" text,
	"programme" jsonb,
	"seances_faites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"genere_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cockpit_jours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cockpit_jours" ADD CONSTRAINT "cockpit_jours_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cockpit_jours_jour_idx" ON "cockpit_jours" USING btree ("instance_id","jour");--> statement-breakpoint
CREATE POLICY "cockpit_jours_instance_isolation" ON "cockpit_jours" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);