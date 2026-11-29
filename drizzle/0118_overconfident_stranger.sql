CREATE TABLE "marketing_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"publication_id" uuid NOT NULL,
	"type_mime" text NOT NULL,
	"image" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketing_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_publications" ADD COLUMN "validee_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "marketing_photos" ADD CONSTRAINT "marketing_photos_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_photos" ADD CONSTRAINT "marketing_photos_publication_id_marketing_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."marketing_publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_photos_publication_idx" ON "marketing_photos" USING btree ("instance_id","publication_id");--> statement-breakpoint
CREATE POLICY "marketing_photos_instance_isolation" ON "marketing_photos" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);