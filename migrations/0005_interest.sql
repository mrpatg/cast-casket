CREATE TABLE `interest_day` (
	`kind` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`day` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`followers` integer,
	`picks` integer,
	PRIMARY KEY(`kind`, `tmdb_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `favorite_thing_idx` ON `favorite` (`kind`,`tmdb_id`);--> statement-breakpoint
CREATE INDEX `pick_item_person_idx` ON `pick_item` (`person_id`);