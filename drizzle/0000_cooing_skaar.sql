CREATE TABLE `games` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`elo` integer NOT NULL,
	`color` text NOT NULL,
	`result` text NOT NULL,
	`pgn` text NOT NULL,
	`moves` integer NOT NULL,
	`resignation` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `games_user_created` ON `games` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`username_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`teddy_key` text,
	`teddy_version` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profiles_username_unique` ON `profiles` (`username_key`);