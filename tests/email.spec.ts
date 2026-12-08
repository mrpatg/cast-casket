/**
 * Email (Resend, faked by scripts/mock-upstream.mjs at /emails; read back
 * from /__emails): welcome + confirm email, password reset, death alerts
 * with one-click unsubscribe.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

interface SentEmail {
  to: string[];
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

async function emailsTo(request: APIRequestContext, address: string): Promise<SentEmail[]> {
  const all = (await (await request.get(`${MOCK}/__emails`)).json()) as SentEmail[];
  return all.filter((e) => e.to.includes(address));
}

async function waitForEmail(request: APIRequestContext, address: string, subject: RegExp): Promise<SentEmail> {
  let found: SentEmail | undefined;
  await expect
    .poll(async () => (found = (await emailsTo(request, address)).find((e) => subject.test(e.subject))) !== undefined, { timeout: 15_000 })
    .toBe(true);
  return found!;
}

const linkIn = (text: string, path: string) => {
  const m = new RegExp(`https?://[^\\s]+${path.replace(/[?/]/g, '\\$&')}[^\\s]*`).exec(text);
  expect(m, `no ${path} link in:\n${text}`).toBeTruthy();
  return new URL(m![0]);
};

async function signUp(request: APIRequestContext, name: string) {
  const email = `${name.toLowerCase()}-${unique()}@example.com`;
  const res = await request.post('/api/auth/sign-up/email', { data: { name, email, password: 'correct-horse-9' }, headers: { origin: 'http://localhost:8788' } });
  expect(res.ok(), await res.text()).toBe(true);
  return { email, auth: { authorization: `Bearer ${res.headers()['set-auth-token']}` } };
}

test('sign-up sends a welcome email that confirms the address', async ({ request, page }) => {
  const { email, auth } = await signUp(request, 'Wren');
  const welcome = await waitForEmail(request, email, /^Welcome to CastCasket$/);
  expect(welcome.html).toContain('Confirm my email');
  expect((await (await request.get('/api/v1/me', { headers: auth })).json()).user).toMatchObject({ emailVerified: false });

  // Alerts can't be turned on before the address is confirmed.
  expect((await request.put('/api/v1/me/alerts', { headers: auth, data: { deathAlerts: true } })).status()).toBe(409);

  const link = linkIn(welcome.text, '/api/auth/verify-email');
  await page.goto(link.pathname + link.search);
  await expect(page).toHaveURL(/\/account\?verified=1/);
  await expect(page.getByText('Thanks, your email is confirmed.')).toBeVisible();
  await expect(page.getByLabel('Email me death alerts')).not.toBeChecked();
  expect((await (await request.get('/api/v1/me', { headers: auth })).json()).user).toMatchObject({ emailVerified: true });
});

test('forgot password: email link, new password, old one stops working', async ({ request, page }) => {
  const { email } = await signUp(request, 'Moss');
  await page.goto('/signin');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('If that email has an account')).toBeVisible();

  // Unknown addresses get the same answer and no email.
  const nobody = `nobody-${unique()}@example.com`;
  const res = await request.post('/api/auth/request-password-reset', { data: { email: nobody, redirectTo: '/reset-password' }, headers: { origin: 'http://localhost:8788' } });
  expect(res.ok()).toBe(true);

  const reset = await waitForEmail(request, email, /^Reset your CastCasket password$/);
  const link = linkIn(reset.text, '/reset-password?token=');
  expect(await emailsTo(request, nobody)).toEqual([]);

  await page.goto(link.pathname + link.search);
  await page.getByLabel('New password').fill('brand-new-pass-7');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password saved.')).toBeVisible();

  const login = (password: string) => request.post('/api/auth/sign-in/email', { data: { email, password }, headers: { origin: 'http://localhost:8788' } });
  expect((await login('correct-horse-9')).ok()).toBe(false);
  expect((await login('brand-new-pass-7')).ok()).toBe(true);

  // The link works once.
  await page.goto(link.pathname + link.search);
  await page.getByLabel('New password').fill('another-pass-8');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('That link has expired or was already used.')).toBeVisible();
});

test('death alerts: opt in, the cron emails about a followed person, one-click unsubscribe', async ({ request }) => {
  const { email, auth } = await signUp(request, 'Vale');
  const welcome = await waitForEmail(request, email, /^Welcome/);
  const verify = linkIn(welcome.text, '/api/auth/verify-email');
  await request.get(verify.pathname + verify.search, { maxRedirects: 0 });

  expect(await (await request.get('/api/v1/me/alerts', { headers: auth })).json()).toEqual({ deathAlerts: false, emailVerified: true, emailEnabled: true });
  expect((await request.put('/api/v1/me/alerts', { headers: auth, data: { deathAlerts: 'yes' } })).status()).toBe(400);
  expect(await (await request.put('/api/v1/me/alerts', { headers: auth, data: { deathAlerts: true } })).json()).toMatchObject({ deathAlerts: true });

  // Pearl Dunmore died ten days ago (tests/fixtures/data.mjs); Cora Pennington is alive.
  for (const id of [23, 3]) expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id } })).ok()).toBe(true);
  expect((await request.get('/cdn-cgi/handler/scheduled')).ok()).toBe(true);

  const alert = await waitForEmail(request, email, /has died$/);
  expect(alert.subject).toBe('Pearl Dunmore has died');
  expect(alert.text).toContain('/person/23-pearl-dunmore');
  expect(alert.text).toContain('a favorite of yours');
  expect(alert.text).not.toContain('Cora');
  expect(alert.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

  // Nobody hears twice.
  await request.get('/cdn-cgi/handler/scheduled');
  await new Promise((r) => setTimeout(r, 2000));
  expect((await emailsTo(request, email)).filter((e) => /has died/.test(e.subject))).toHaveLength(1);

  // The person is now in Recent cast deaths too.
  const deaths = (await (await request.get('/api/v1/lists/recent-deaths')).json()).items;
  expect(deaths[0]).toMatchObject({ id: 23, name: 'Pearl Dunmore' });

  // One-click unsubscribe (RFC 8058): POST to the List-Unsubscribe URL.
  const unsub = new URL(alert.headers!['List-Unsubscribe'].slice(1, -1));
  expect((await request.post('/api/v1/alerts/unsubscribe?token=bogus', { form: { 'List-Unsubscribe': 'One-Click' } })).status()).toBe(404);
  expect((await request.post(unsub.pathname + unsub.search, { form: { 'List-Unsubscribe': 'One-Click' } })).ok()).toBe(true);
  expect(await (await request.get('/api/v1/me/alerts', { headers: auth })).json()).toMatchObject({ deathAlerts: false });
});

test('unsubscribe page turns alerts off with a button', async ({ request, page }) => {
  const { email, auth } = await signUp(request, 'Rook');
  const welcome = await waitForEmail(request, email, /^Welcome/);
  const verify = linkIn(welcome.text, '/api/auth/verify-email');
  await request.get(verify.pathname + verify.search, { maxRedirects: 0 });
  await request.put('/api/v1/me/alerts', { headers: auth, data: { deathAlerts: true } });
  await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id: 23 } });
  await request.get('/cdn-cgi/handler/scheduled');
  const alert = await waitForEmail(request, email, /has died$/);
  const link = linkIn(alert.text, '/unsubscribe?token=');
  await page.goto(link.pathname + link.search);
  await page.getByRole('button', { name: 'Turn off alerts' }).click();
  await expect(page.getByText('Done. Death alerts are off.')).toBeVisible();
  expect(await (await request.get('/api/v1/me/alerts', { headers: auth })).json()).toMatchObject({ deathAlerts: false });
});
