CREATE TABLE "auth_rate_limits" (
	"bucket_key" text PRIMARY KEY NOT NULL,
	"window_start" bigint NOT NULL,
	"attempts" integer NOT NULL,
	CONSTRAINT "auth_rate_limits_attempts_nonnegative" CHECK ("auth_rate_limits"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"elo" integer NOT NULL,
	"color" text NOT NULL,
	"result" text NOT NULL,
	"pgn" text NOT NULL,
	"moves" integer NOT NULL,
	"resignation" boolean DEFAULT false NOT NULL,
	"opponent_type" text DEFAULT 'teddy' NOT NULL,
	"opponent_name" text,
	"mode" text DEFAULT 'teddychess' NOT NULL,
	"room_id" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "games_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "online_room_requests" (
	"room_id" text NOT NULL,
	"user_id" text NOT NULL,
	"request_id" text NOT NULL,
	"payload" text NOT NULL,
	"base_revision" integer NOT NULL,
	"applied_revision" integer NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "online_room_requests_room_id_user_id_request_id_pk" PRIMARY KEY("room_id","user_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "online_rooms" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"mode" text DEFAULT 'teddychess' NOT NULL,
	"host_user_id" text NOT NULL,
	"guest_user_id" text,
	"host_name" text NOT NULL,
	"guest_name" text,
	"host_color" text NOT NULL,
	"status" text NOT NULL,
	"state_json" jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	CONSTRAINT "online_rooms_different_players" CHECK ("online_rooms"."guest_user_id" IS NULL OR "online_rooms"."host_user_id" <> "online_rooms"."guest_user_id"),
	CONSTRAINT "online_rooms_state_status" CHECK ("online_rooms"."state_json"->>'status' = "online_rooms"."status"),
	CONSTRAINT "online_rooms_revision_nonnegative" CHECK ("online_rooms"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"username_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"teddy_key" text,
	"teddy_version" text,
	CONSTRAINT "profiles_username_format" CHECK ("profiles"."username" ~ '^[A-Za-z0-9_]{3,20}$'),
	CONSTRAINT "profiles_username_normalized" CHECK ("profiles"."username_key" = lower("profiles"."username"))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teddy_photos" (
	"user_id" text PRIMARY KEY NOT NULL,
	"bytes" "bytea" NOT NULL,
	"content_type" text NOT NULL,
	"version" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "teddy_photos_size" CHECK (octet_length("teddy_photos"."bytes") BETWEEN 1 AND 5242880),
	CONSTRAINT "teddy_photos_type" CHECK ("teddy_photos"."content_type" IN ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"recovery_hash" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_room_id_online_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."online_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_room_requests" ADD CONSTRAINT "online_room_requests_room_id_online_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."online_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_room_requests" ADD CONSTRAINT "online_room_requests_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_rooms" ADD CONSTRAINT "online_rooms_host_user_id_profiles_user_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_rooms" ADD CONSTRAINT "online_rooms_guest_user_id_profiles_user_id_fk" FOREIGN KEY ("guest_user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teddy_photos" ADD CONSTRAINT "teddy_photos_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_user_created" ON "games" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "games_user_room_unique" ON "games" USING btree ("user_id","room_id");--> statement-breakpoint
CREATE UNIQUE INDEX "online_rooms_code_unique" ON "online_rooms" USING btree ("code");--> statement-breakpoint
CREATE INDEX "online_rooms_host_updated" ON "online_rooms" USING btree ("host_user_id","updated_at");--> statement-breakpoint
CREATE INDEX "online_rooms_guest_updated" ON "online_rooms" USING btree ("guest_user_id","updated_at");--> statement-breakpoint
CREATE INDEX "online_rooms_host_waiting" ON "online_rooms" USING btree ("host_user_id","status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_username_unique" ON "profiles" USING btree ("username_key");--> statement-breakpoint
CREATE INDEX "sessions_user" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry" ON "sessions" USING btree ("expires_at");