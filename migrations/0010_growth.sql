CREATE TABLE `mistake_report` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`name` text,
	`problem` text NOT NULL,
	`note` text,
	`count` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mistake_report_status_idx` ON `mistake_report` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `mistake_report_thing_idx` ON `mistake_report` (`kind`,`tmdb_id`,`problem`,`status`);--> statement-breakpoint
CREATE TABLE `person_index` (
	`person_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`checked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `person_index_checked_idx` ON `person_index` (`checked_at`);--> statement-breakpoint
CREATE TABLE `signup_source` (
	`user_id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`landing` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `signup_source_created_idx` ON `signup_source` (`created_at`);--> statement-breakpoint
CREATE TABLE `visit_day` (
	`day` text NOT NULL,
	`source` text NOT NULL,
	`landing` text NOT NULL,
	`visits` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `source`, `landing`)
);
