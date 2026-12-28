CREATE TABLE `post` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`summary` text,
	`body` text NOT NULL,
	`html` text NOT NULL,
	`words` integer DEFAULT 0 NOT NULL,
	`cover_ref` text,
	`cover_path` text,
	`author` text,
	`note` text,
	`published` integer DEFAULT false NOT NULL,
	`publish_at` integer,
	`archived_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `post_slug_unique` ON `post` (`slug`);--> statement-breakpoint
CREATE INDEX `post_live_idx` ON `post` (`published`,`archived_at`,`publish_at`);--> statement-breakpoint
CREATE TABLE `post_mention` (
	`post_id` integer NOT NULL,
	`kind` text NOT NULL,
	`ref` text NOT NULL,
	`name` text NOT NULL,
	`image_path` text,
	`backdrop_path` text,
	`year` integer,
	`position` integer NOT NULL,
	PRIMARY KEY(`post_id`, `kind`, `ref`),
	FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `post_mention_ref_idx` ON `post_mention` (`kind`,`ref`);