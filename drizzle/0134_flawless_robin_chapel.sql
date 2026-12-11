ALTER TABLE "taches" ADD COLUMN "interne" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "taches" ADD COLUMN "plan_action_id" uuid;--> statement-breakpoint
CREATE INDEX "taches_plan_action_idx" ON "taches" USING btree ("plan_action_id");--> statement-breakpoint
ALTER TABLE "taches" ADD CONSTRAINT "taches_plan_action_id_fk" FOREIGN KEY ("plan_action_id") REFERENCES "plan_actions"("id") ON DELETE SET NULL;
