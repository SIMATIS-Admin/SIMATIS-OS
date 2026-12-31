CREATE TABLE "mail_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"ordre" integer NOT NULL,
	"pliee" boolean DEFAULT false NOT NULL,
	"role" text
);
--> statement-breakpoint
ALTER TABLE "mail_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD COLUMN "section_id" uuid;--> statement-breakpoint
ALTER TABLE "mail_sections" ADD CONSTRAINT "mail_sections_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_sections" ADD CONSTRAINT "mail_sections_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_sections_role_idx" ON "mail_sections" USING btree ("boite_id","role");--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD CONSTRAINT "mail_libelles_section_id_mail_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."mail_sections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "mail_sections_instance_isolation" ON "mail_sections" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
INSERT INTO "mail_sections" ("instance_id", "boite_id", "nom", "ordre", "pliee", "role")
SELECT "b"."instance_id", "b"."id", "s"."nom", "s"."ordre", "s"."role" = 'archives', "s"."role"
FROM "mail_boites" "b" CROSS JOIN (VALUES ('Clients', 0, 'clients'), ('Autres', 1, 'autres'), ('Archives', 2, 'archives')) AS "s" ("nom", "ordre", "role");--> statement-breakpoint
-- La colonne garde l'aspect qu'elle avait : relié à une entreprise, un libellé était sous « Clients ».
UPDATE "mail_libelles" "l" SET "section_id" = "s"."id" FROM "mail_sections" "s" WHERE "s"."boite_id" = "l"."boite_id" AND "s"."role" = 'clients' AND "l"."entreprise_id" IS NOT NULL;
