/**
 * Outgoing email through Resend (https://resend.com), plus the branded
 * template every message uses (same approach as personal-saas). Without a
 * RESEND_API_KEY secret, emails are logged and skipped, so local development
 * and fresh deploys keep working; "Forgot password" then says it's off.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { count } from './usage';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
}

export type EmailResult = { ok: true; id?: string } | { ok: false; skipped?: boolean; error: string };

const vars = env as { RESEND_API_KEY?: string; RESEND_BASE_URL?: string };

export const emailEnabled = () => Boolean(vars.RESEND_API_KEY);

/** Sends one email. Never throws: failures are logged and returned. */
export async function sendEmail(msg: EmailMessage): Promise<EmailResult> {
  const key = vars.RESEND_API_KEY;
  if (!key) {
    console.log(`[email skipped: no RESEND_API_KEY] subject="${msg.subject}"`);
    return { ok: false, skipped: true, error: 'Email is not set up (RESEND_API_KEY is missing).' };
  }
  try {
    const res = await fetch(`${(vars.RESEND_BASE_URL || 'https://api.resend.com').replace(/\/$/, '')}/emails`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: site.email.from,
        to: [msg.to],
        ...(site.email.replyTo ? { reply_to: site.email.replyTo } : {}),
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(msg.headers ? { headers: msg.headers } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      console.error(`Resend error ${res.status}: ${body.message ?? 'unknown'}`);
      return { ok: false, error: body.message ?? `Resend returned ${res.status}` };
    }
    count('email');
    return { ok: true, id: body.id };
  } catch (err) {
    console.error('Email send failed', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Email send failed' };
  }
}

/* ---------- Template ---------- */

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface TemplateInput {
  /** Short line shown in inbox previews. */
  preview: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  /** Linked lines (name and a short note) shown above the button. */
  items?: { label: string; url: string; note?: string }[];
  footnote?: string;
}

/** Matching HTML and plain-text bodies in the site's (light) colors. */
export function renderEmail(t: TemplateInput): { html: string; text: string } {
  const c = site.colors.light;
  const muted = '#6b6368';
  const p = (s: string) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${c.ink}">${escapeHtml(s).replace(/\n/g, '<br>')}</p>`;
  const button = t.button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(t.button.url)}" style="display:inline-block;padding:12px 24px;border-radius:10px;background:${c.primary};color:${c.primaryForeground};font-size:15px;font-weight:600;text-decoration:none">${escapeHtml(t.button.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:${c.canvas};font-family:'Open Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(t.preview)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.canvas};padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 4px 16px;font-size:18px;font-weight:700;color:${c.ink}">Cast<span style="color:${c.primary}">Casket</span></td></tr>
<tr><td style="background:${c.surface};border-radius:16px;padding:32px 28px;border:1px solid rgba(0,0,0,0.06)">
<h1 style="margin:0 0 16px;font-weight:700;font-size:24px;line-height:1.25;color:${c.ink}">${escapeHtml(t.heading)}</h1>
${t.paragraphs.map(p).join('\n')}
${(t.items ?? []).map((i) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:${c.ink}"><a href="${escapeHtml(i.url)}" style="color:${c.primary};font-weight:600">${escapeHtml(i.label)}</a>${i.note ? `<br><span style="font-size:13px;color:${muted}">${escapeHtml(i.note)}</span>` : ''}</p>`).join('\n')}
${button}
${t.footnote ? `<p style="margin:0;font-size:13px;line-height:1.5;color:${muted}">${escapeHtml(t.footnote)}</p>` : ''}
</td></tr>
<tr><td style="padding:16px 4px;font-size:12px;color:${muted}">${escapeHtml(site.name)} · <a href="${site.url}" style="color:${muted}">${escapeHtml(site.url.replace(/^https:\/\//, ''))}</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    t.heading,
    '',
    ...t.paragraphs.flatMap((s) => [s, '']),
    ...(t.items ?? []).flatMap((i) => [`${i.label}: ${i.url}`, ...(i.note ? [i.note] : []), '']),
    ...(t.button ? [`${t.button.label}: ${t.button.url}`, ''] : []),
    ...(t.footnote ? [t.footnote, ''] : []),
    `${site.name} · ${site.url}`,
  ].join('\n');
  return { html, text };
}

/* ---------- Messages ---------- */

export const RESET_LINK_HOURS = 2;

export function resetEmail(name: string, link: string) {
  const { html, text } = renderEmail({
    preview: 'Choose a new password',
    heading: 'Reset your password',
    paragraphs: [`Hi ${name.split(' ')[0]}, someone (hopefully you) asked to reset your ${site.name} password.`],
    button: { label: 'Choose a new password', url: link },
    footnote: `This link works once and expires in ${RESET_LINK_HOURS} hours. If you didn't ask for it, ignore this email and nothing changes.`,
  });
  return { subject: `Reset your ${site.name} password`, html, text };
}

/** Sign-up (welcome) or later "confirm your email" message, with the confirmation link. */
export function verifyEmail(name: string, link: string, welcome: boolean) {
  const first = name.split(' ')[0];
  const { html, text } = renderEmail(
    welcome
      ? {
          preview: 'Your account is ready. Confirm your email to finish.',
          heading: `Welcome, ${first}`,
          paragraphs: [
            `Your ${site.name} account is ready. Star the people, movies and shows you care about, and draft picks: a lineup of up to 20 cast members you can name and share.`,
            'Confirm your email so we can send you death alerts for the people you follow (if you turn them on) and password resets.',
          ],
          button: { label: 'Confirm my email', url: link },
          footnote: "If you didn't create this account, ignore this email.",
        }
      : {
          preview: 'Confirm your email address',
          heading: 'Confirm your email',
          paragraphs: [`Hi ${first}, tap the button to confirm this is your email address for ${site.name}.`],
          button: { label: 'Confirm my email', url: link },
          footnote: "This link expires in 3 days. If you didn't ask for it, ignore this email.",
        },
  );
  return { subject: welcome ? `Welcome to ${site.name}` : `Confirm your ${site.name} email`, html, text };
}
