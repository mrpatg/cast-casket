CREATE TABLE `collection` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`published` integer DEFAULT false NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`featured` integer DEFAULT false NOT NULL,
	`feature_rank` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `collection_slug_unique` ON `collection` (`slug`);--> statement-breakpoint
CREATE INDEX `collection_live_idx` ON `collection` (`published`,`archived_at`);--> statement-breakpoint
CREATE TABLE `collection_item` (
	`collection_id` integer NOT NULL,
	`kind` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`name` text NOT NULL,
	`image_path` text,
	`year` integer,
	`note` text,
	`position` integer NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`collection_id`, `kind`, `tmdb_id`),
	FOREIGN KEY (`collection_id`) REFERENCES `collection`(`id`) ON UPDATE no action ON DELETE cascade
);
