CREATE TABLE "desktop_login_code_uses" (
	"jti" text PRIMARY KEY NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "desktop_login_code_uses_expires_at_idx" ON "desktop_login_code_uses" USING btree ("expires_at");