CREATE TABLE `death` (
	`person_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`died` text NOT NULL,
	`died_precision` text,
	`age` integer,
	`photo` text,
	`wikipedia` text,
	`first_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `death_died` ON `death` (`died`);--> statement-breakpoint
CREATE TABLE `death_credit` (
	`person_id` integer NOT NULL,
	`title_key` text NOT NULL,
	`character` text,
	PRIMARY KEY(`person_id`, `title_key`)
);
--> statement-breakpoint
CREATE TABLE `title` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`name` text NOT NULL,
	`path` text NOT NULL,
	`start_year` integer,
	`end_year` integer,
	`poster` text,
	`cast_total` integer NOT NULL,
	`alive` integer NOT NULL,
	`dead` integer NOT NULL,
	`unknown` integer NOT NULL,
	`percent_dead` integer,
	`latest_death_id` integer,
	`latest_death_name` text,
	`latest_death_date` text,
	`checked_at` integer NOT NULL,
	`first_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `title_latest_death` ON `title` (`latest_death_date`);--> statement-breakpoint
CREATE INDEX `title_checked` ON `title` (`checked_at`);--> statement-breakpoint
CREATE INDEX `title_percent` ON `title` (`percent_dead`);