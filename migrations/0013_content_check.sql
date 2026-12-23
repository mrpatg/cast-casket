CREATE TABLE `content_check` (
	`day` text NOT NULL,
	`check_id` text NOT NULL,
	`status` text NOT NULL,
	`checked` integer NOT NULL,
	`found` integer NOT NULL,
	`detail` text NOT NULL,
	`items` text DEFAULT '[]' NOT NULL,
	`ran_at` integer NOT NULL,
	PRIMARY KEY(`day`, `check_id`)
);
