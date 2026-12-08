CREATE TABLE `alert_pref` (
	`user_id` text PRIMARY KEY NOT NULL,
	`death_alerts` integer DEFAULT false NOT NULL,
	`unsubscribe_token` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_pref_unsubscribe_token_unique` ON `alert_pref` (`unsubscribe_token`);--> statement-breakpoint
CREATE TABLE `alert_sent` (
	`user_id` text NOT NULL,
	`person_id` integer NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `person_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `title` ADD `last_survivor_id` integer;--> statement-breakpoint
ALTER TABLE `title` ADD `last_survivor_name` text;