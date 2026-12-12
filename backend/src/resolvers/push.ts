// Web push for timer alerts: devices register a push subscription, and a
// running timer schedules the alerts it will reach so they arrive even when
// the app is closed or the phone is locked. Sending happens in ../push.ts.
import type { GraphQLContext } from '../context.js';
import { fromGlobalId } from '../ids.js';
import { vapidPublicKey } from '../push.js';

const MAX_ALERTS = 8;
const MAX_DELAY_SECONDS = 24 * 60 * 60;

function requireUser(ctx: GraphQLContext): string {
  if (!ctx.userId) throw new Error('Unauthorized');
  return ctx.userId;
}

// Habits are addressed by their raw id; accept a global id too.
function rawHabitId(id: string): string {
  const parsed = fromGlobalId(id);
  return parsed && parsed.type === 'Habit' ? parsed.id : id;
}

function clip(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max);
}

interface AlertInput {
  delaySeconds: number;
  title: string;
  body?: string | null;
  tag?: string | null;
  url?: string | null;
}

export const pushResolvers = {
  Query: {
    pushConfig: () => ({ vapidPublicKey: vapidPublicKey() }),
  },

  Mutation: {
    savePushSubscription: async (
      _: unknown,
      args: { input: { endpoint: string; p256dh: string; auth: string; userAgent?: string | null } },
      ctx: GraphQLContext,
    ) => {
      const userId = requireUser(ctx);
      const { endpoint, p256dh, auth } = args.input;
      if (!/^https:\/\//.test(endpoint) || endpoint.length > 2048) throw new Error('Invalid push endpoint');
      if (!p256dh || !auth || p256dh.length > 256 || auth.length > 256) throw new Error('Invalid push keys');
      const { error } = await ctx.db.from('push_subscriptions').upsert({
        endpoint,
        user_id: userId,
        p256dh,
        auth,
        user_agent: args.input.userAgent ? clip(args.input.userAgent, 300) : null,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
      return true;
    },

    deletePushSubscription: async (_: unknown, args: { endpoint: string }, ctx: GraphQLContext) => {
      const userId = requireUser(ctx);
      await ctx.db.from('scheduled_pushes').delete().eq('user_id', userId).eq('endpoint', args.endpoint).is('sent_at', null);
      const { error } = await ctx.db.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', args.endpoint);
      if (error) throw new Error(error.message);
      return true;
    },

    // Replaces the habit's pending alerts with these. Delays are relative so
    // the phone's clock doesn't have to agree with the server's.
    scheduleTimerAlerts: async (
      _: unknown,
      args: { habitId: string; endpoint: string; alerts: AlertInput[] },
      ctx: GraphQLContext,
    ) => {
      const userId = requireUser(ctx);
      const habitId = rawHabitId(args.habitId);
      if (args.alerts.length > MAX_ALERTS) throw new Error(`At most ${MAX_ALERTS} alerts per timer`);

      const { data: sub, error: subError } = await ctx.db
        .from('push_subscriptions')
        .select('endpoint')
        .eq('endpoint', args.endpoint)
        .eq('user_id', userId)
        .maybeSingle();
      if (subError) throw new Error(subError.message);
      if (!sub) throw new Error('Push subscription not found');

      const { error: delError } = await ctx.db
        .from('scheduled_pushes')
        .delete()
        .eq('user_id', userId)
        .eq('habit_id', habitId)
        .is('sent_at', null);
      if (delError) throw new Error(delError.message);

      const now = Date.now();
      const rows = args.alerts
        .filter(a => Number.isFinite(a.delaySeconds) && a.delaySeconds >= 0 && a.delaySeconds <= MAX_DELAY_SECONDS)
        .map(a => ({
          user_id: userId,
          habit_id: habitId,
          endpoint: args.endpoint,
          fire_at: new Date(now + a.delaySeconds * 1000).toISOString(),
          title: clip(a.title, 120) || 'North',
          body: clip(a.body, 240),
          tag: a.tag ? clip(a.tag, 120) : null,
          url: a.url && a.url.startsWith('/') && !a.url.startsWith('//') ? clip(a.url, 500) : null,
        }));
      if (rows.length) {
        const { error } = await ctx.db.from('scheduled_pushes').insert(rows);
        if (error) throw new Error(error.message);
      }
      return true;
    },

    cancelTimerAlerts: async (_: unknown, args: { habitId: string }, ctx: GraphQLContext) => {
      const userId = requireUser(ctx);
      const { error } = await ctx.db
        .from('scheduled_pushes')
        .delete()
        .eq('user_id', userId)
        .eq('habit_id', rawHabitId(args.habitId))
        .is('sent_at', null);
      if (error) throw new Error(error.message);
      return true;
    },
  },
};
