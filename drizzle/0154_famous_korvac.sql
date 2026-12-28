CREATE TABLE "mail_filtres" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"de" text,
	"objet" text,
	"libelle_id" uuid,
	"hors_boite" boolean DEFAULT false NOT NULL,
	CONSTRAINT "mail_filtres_critere" CHECK ("mail_filtres"."de" is not null or "mail_filtres"."objet" is not null),
	CONSTRAINT "mail_filtres_action" CHECK ("mail_filtres"."libelle_id" is not null or "mail_filtres"."hors_boite")
);
--> statement-breakpoint
ALTER TABLE "mail_filtres" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_dossiers" ADD COLUMN "oublie" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD COLUMN "a_pousser_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_filtres" ADD CONSTRAINT "mail_filtres_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filtres" ADD CONSTRAINT "mail_filtres_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filtres" ADD CONSTRAINT "mail_filtres_libelle_id_mail_libelles_id_fk" FOREIGN KEY ("libelle_id") REFERENCES "public"."mail_libelles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_filtres_libelle_idx" ON "mail_filtres" USING btree ("libelle_id");--> statement-breakpoint
CREATE POLICY "mail_filtres_instance_isolation" ON "mail_filtres" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);