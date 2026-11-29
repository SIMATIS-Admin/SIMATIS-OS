CREATE TABLE "marketing_semaines_lancees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"semaine" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketing_semaines_lancees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_plans" ADD COLUMN "a_relire" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "marketing_semaines_lancees" ADD CONSTRAINT "marketing_semaines_lancees_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_semaines_lancees_idx" ON "marketing_semaines_lancees" USING btree ("instance_id","semaine");--> statement-breakpoint
CREATE POLICY "marketing_semaines_lancees_instance_isolation" ON "marketing_semaines_lancees" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);