CREATE TABLE "cockpit_semaines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lundi" date NOT NULL,
	"proposition" jsonb NOT NULL,
	"validee_le" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cockpit_semaines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cockpit_semaines" ADD CONSTRAINT "cockpit_semaines_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cockpit_semaines_lundi_idx" ON "cockpit_semaines" USING btree ("instance_id","lundi");--> statement-breakpoint
CREATE POLICY "cockpit_semaines_instance_isolation" ON "cockpit_semaines" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);