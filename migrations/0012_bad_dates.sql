-- Impossible death dates already saved (src/lib/people.ts lifeOf() no longer accepts them).
-- Deaths in the future aren't deaths. Titles that counted one are dropped: they're looked up again when opened.
DELETE FROM `death_credit` WHERE `person_id` IN (SELECT `person_id` FROM `death` WHERE `died` > date('now', '+1 day'));--> statement-breakpoint
DELETE FROM `death` WHERE `died` > date('now', '+1 day');--> statement-breakpoint
DELETE FROM `title` WHERE `latest_death_date` > date('now', '+1 day');--> statement-breakpoint
-- An age at death under 1 or over 122 comes from a wrong date.
UPDATE `death` SET `age` = NULL WHERE `age` < 1 OR `age` > 122;
