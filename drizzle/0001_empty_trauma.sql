CREATE TABLE `online_room_requests` (
	`room_id` text NOT NULL,
	`user_id` text NOT NULL,
	`request_id` text NOT NULL,
	`payload` text NOT NULL,
	`base_revision` integer NOT NULL,
	`applied_revision` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`room_id`, `user_id`, `request_id`),
	FOREIGN KEY (`room_id`) REFERENCES `online_rooms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `online_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`mode` text DEFAULT 'teddychess' NOT NULL,
	`host_user_id` text NOT NULL,
	`guest_user_id` text,
	`host_name` text NOT NULL,
	`guest_name` text,
	`host_color` text NOT NULL,
	`status` text NOT NULL,
	`state_json` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`last_write_token` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`host_user_id`) REFERENCES `profiles`(`user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_user_id`) REFERENCES `profiles`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `online_rooms_code_unique` ON `online_rooms` (`code`);--> statement-breakpoint
CREATE INDEX `online_rooms_host_updated` ON `online_rooms` (`host_user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `online_rooms_guest_updated` ON `online_rooms` (`guest_user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `online_rooms_host_waiting` ON `online_rooms` (`host_user_id`,`status`,`expires_at`);--> statement-breakpoint
ALTER TABLE `games` ADD `opponent_type` text DEFAULT 'teddy' NOT NULL;--> statement-breakpoint
ALTER TABLE `games` ADD `opponent_name` text;--> statement-breakpoint
ALTER TABLE `games` ADD `mode` text DEFAULT 'teddychess' NOT NULL;--> statement-breakpoint
ALTER TABLE `games` ADD `room_id` text REFERENCES online_rooms(id) ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `games_user_room_unique` ON `games` (`user_id`,`room_id`);
