// Sends due timer alerts. Called every few seconds by a pg_cron job (see
// supabase/migrations/*_timer_push.sql), only when something is due.
import webpush from 'web-push';
import type { SupabaseClient } from '@supabase/supabase-js';

// An alert this late is no use any more (the timer has long passed the point).
const STALE_MS = 2 * 60 * 1000;

let configured: boolean | null = null;

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY?.trim() || null;
}

function configure(): boolean {
  if (configured !== null) return configured;
  const pub = vapidPublicKey();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return (configured = false);
  const subject = process.env.VAPID_SUBJECT?.trim() || 'https://north-mjrinker.vercel.app';
  webpush.setVapidDetails(subject, pub, priv);
  return (configured = true);
}

// Optional shared secret: when PUSH_CRON_SECRET is set, callers must send it.
// Without it the route is still harmless: it only sends alerts already due.
export function cronAuthorized(authorization: string | undefined): boolean {
  const secret = process.env.PUSH_CRON_SECRET?.trim();
  if (!secret) return true;
  return authorization === `Bearer ${secret}`;
}

interface DueRow {
  id: string;
  endpoint: string;
  fire_at: string;
  title: string;
  body: string;
  tag: string | null;
  url: string | null;
}

interface SubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function sendDuePushes(db: SupabaseClient): Promise<{ sent: number; skipped: number; failed: number; configured: boolean }> {
  if (!configure()) return { sent: 0, skipped: 0, failed: 0, configured: false };
  const nowIso = new Date().toISOString();

  // Claim due rows: the UPDATE … WHERE sent_at IS NULL means overlapping
  // calls never get the same row.
  const { data: claimed, error } = await db
    .from('scheduled_pushes')
    .update({ sent_at: nowIso })
    .is('sent_at', null)
    .lte('fire_at', nowIso)
    .select('id, endpoint, fire_at, title, body, tag, url');
  if (error) throw new Error(error.message);
  const rows = (claimed ?? []) as DueRow[];

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  if (rows.length) {
    const endpoints = [...new Set(rows.map(r => r.endpoint))];
    const { data: subs, error: subError } = await db
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .in('endpoint', endpoints);
    if (subError) throw new Error(subError.message);
    const byEndpoint = new Map(((subs ?? []) as SubRow[]).map(s => [s.endpoint, s]));
    const gone = new Set<string>();

    await Promise.all(
      rows.map(async row => {
        const sub = byEndpoint.get(row.endpoint);
        if (!sub || Date.now() - Date.parse(row.fire_at) > STALE_MS) {
          skipped++;
          return;
        }
        const payload = JSON.stringify({ title: row.title, body: row.body, tag: row.tag, url: row.url });
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: 120, urgency: 'high', timeout: 6000 },
          );
          sent++;
        } catch (e) {
          failed++;
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) gone.add(sub.endpoint);
        }
      }),
    );

    if (gone.size) await db.from('push_subscriptions').delete().in('endpoint', [...gone]);
  }

  // Housekeeping: drop alerts sent more than a day ago.
  await db
    .from('scheduled_pushes')
    .delete()
    .lt('sent_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

  return { sent, skipped, failed, configured: true };
}
