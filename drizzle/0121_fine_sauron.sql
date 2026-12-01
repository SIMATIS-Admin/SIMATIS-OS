CREATE TABLE "marketing_reactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"publication_id" uuid NOT NULL,
	"reagi_le" date NOT NULL,
	"type" text NOT NULL,
	"prenom" text DEFAULT '' NOT NULL,
	"nom" text NOT NULL,
	"fonction" text DEFAULT '' NOT NULL,
	"entreprise" text DEFAULT '' NOT NULL,
	"lien_linkedin" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"contact_id" uuid,
	"opportunite_id" uuid
);
--> statement-breakpoint
ALTER TABLE "marketing_reactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_reactions" ADD CONSTRAINT "marketing_reactions_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_reactions" ADD CONSTRAINT "marketing_reactions_publication_id_marketing_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."marketing_publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_reactions" ADD CONSTRAINT "marketing_reactions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_reactions" ADD CONSTRAINT "marketing_reactions_opportunite_id_opportunites_id_fk" FOREIGN KEY ("opportunite_id") REFERENCES "public"."opportunites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_reactions_instance_idx" ON "marketing_reactions" USING btree ("instance_id");--> statement-breakpoint
CREATE POLICY "marketing_reactions_instance_isolation" ON "marketing_reactions" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);