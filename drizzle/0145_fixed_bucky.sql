CREATE TABLE "inbox_assistant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conversation" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbox_assistant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_assistant" ADD CONSTRAINT "inbox_assistant_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_assistant_instance_idx" ON "inbox_assistant" USING btree ("instance_id");--> statement-breakpoint
CREATE POLICY "inbox_assistant_instance_isolation" ON "inbox_assistant" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);