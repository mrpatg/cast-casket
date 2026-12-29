/**
 * The pending death alerts query (src/lib/alerts.ts), on its own so a test can check its plan.
 *
 * It runs every cron run, so it starts from the few hundred recent deaths and goes to who follows
 * them: `death_credit` is indexed by person only, and asking it for a followed title's cast read all
 * 1.6 million rows per title (2 to 3 billion a day once the first person turned alerts on, Dec 26 2026).
 * CROSS JOIN keeps SQLite on that order.
 */
export const PENDING_ALERTS = `WITH recent AS (
         SELECT person_id, name, died, age FROM death WHERE died >= ? AND died <= date('now', '+1 day')
       ), follows AS (
         SELECT f.user_id, d.*, 'a favorite of yours' AS reason
         FROM recent d CROSS JOIN favorite f ON f.kind = 'person' AND f.tmdb_id = d.person_id
         UNION ALL
         SELECT l.user_id, d.*, 'in your picks "' || l.name || '"'
         FROM recent d CROSS JOIN pick_item i ON i.person_id = d.person_id CROSS JOIN pick_list l ON l.id = i.list_id
         UNION ALL
         SELECT f.user_id, d.*, 'in ' || f.name
         FROM recent d CROSS JOIN death_credit c ON c.person_id = d.person_id
         CROSS JOIN favorite f ON f.kind = substr(c.title_key, 1, instr(c.title_key, ':') - 1) AND f.tmdb_id = CAST(substr(c.title_key, instr(c.title_key, ':') + 1) AS INTEGER)
         WHERE f.kind IN ('movie', 'tv')
       )
       SELECT u.id AS userId, u.email, u.name AS userName, p.unsubscribe_token AS token, fl.person_id AS personId, fl.name, fl.died, fl.age, MIN(fl.reason) AS reason
       FROM follows fl
       CROSS JOIN alert_pref p ON p.user_id = fl.user_id AND p.death_alerts = 1
       CROSS JOIN user u ON u.id = fl.user_id AND u.email_verified = 1
       LEFT JOIN alert_sent s ON s.user_id = fl.user_id AND s.person_id = fl.person_id
       WHERE s.user_id IS NULL AND fl.died >= date(p.updated_at / 1000 - 14 * 86400, 'unixepoch')
       GROUP BY u.id, fl.person_id
       ORDER BY u.id, fl.died DESC`;
