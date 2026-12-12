/** What /api/v1/admin/jobs and the /admin/jobs page show. Reads D1 only. */
import { site } from '../config/site';
import { jobTypes, listJobs, type JobView } from './jobs';
import { cronHistory, type CronRun } from './status';

export interface JobsOverview {
  generatedAt: string;
  limits: { cronEveryMinutes: number; maxItemsPerRun: number; timeBudgetMs: number; dailyChanges: boolean };
  types: ReturnType<typeof jobTypes>;
  jobs: JobView[];
  /** Recent cron runs, newest first (up to six hours): every step timed, jobs worked on. */
  runs: CronRun[];
}

export async function jobsOverview(): Promise<JobsOverview> {
  const [jobs, runs] = await Promise.all([listJobs(), cronHistory()]);
  return {
    generatedAt: new Date().toISOString(),
    limits: { cronEveryMinutes: 10, maxItemsPerRun: site.jobs.maxItemsPerRun, timeBudgetMs: site.jobs.timeBudgetMs, dailyChanges: site.jobs.dailyChanges },
    types: jobTypes(),
    jobs,
    runs,
  };
}
