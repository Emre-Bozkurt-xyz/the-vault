CREATE TABLE "asset_folder_join_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folder_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_folder_join_links_role" CHECK ("asset_folder_join_links"."role" in ('viewer', 'editor'))
);
--> statement-breakpoint
CREATE TABLE "asset_folder_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folder_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_folder_permissions_role" CHECK ("asset_folder_permissions"."role" in ('viewer', 'editor'))
);
--> statement-breakpoint
ALTER TABLE "asset_folder_join_links" ADD CONSTRAINT "asset_folder_join_links_folder_id_asset_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."asset_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_folder_permissions" ADD CONSTRAINT "asset_folder_permissions_folder_id_asset_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."asset_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_folder_permissions" ADD CONSTRAINT "asset_folder_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_folder_join_links_folder_unique" ON "asset_folder_join_links" USING btree ("folder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_folder_permissions_folder_user_unique" ON "asset_folder_permissions" USING btree ("folder_id","user_id");--> statement-breakpoint
CREATE INDEX "asset_folder_permissions_user_id_idx" ON "asset_folder_permissions" USING btree ("user_id");