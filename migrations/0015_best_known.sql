ALTER TABLE `death` ADD `fame` integer;--> statement-breakpoint
ALTER TABLE `death` ADD `known_for` text;--> statement-breakpoint
CREATE INDEX `death_fame_missing` ON `death` (`died`) WHERE "death"."fame" is null;