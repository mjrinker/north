// Hand-off for opening the installed app on a habit. iOS starts a home-screen
// web app opened with webapp:// at its start page, dropping the link's path
// and query, so ?habit=…&timer=… never reaches it. A Shortcut can instead
// queue the link here (with an API key), then open the app, which takes the
// link as it comes to the front.
import type { GraphQLContext } from '../context.js';

const TIMER_ACTIONS = ['start', 'stop', 'pause', 'resume', 'reset'];
// A link older than this was never picked up; it shouldn't fire later.
const LINK_TTL_MS = 2 * 60 * 1000;

function requireUser(ctx: GraphQLContext): string {
  if (!ctx.userId) throw new Error('Unauthorized');
  return ctx.userId;
}

interface LinkRow {
  habit: string;
  timer: string | null;
  created_at: string;
}

export const appLinkResolvers = {
  Mutation: {
    queueAppLink: async (_: unknown, args: { habit: string; timer?: string | null }, ctx: GraphQLContext) => {
      const userId = requireUser(ctx);
      const habit = String(args.habit ?? '').trim();
      if (!habit || habit.length > 200) throw new Error('habit must be a habit ID or name');
      const timer = args.timer ? String(args.timer).trim().toLowerCase() : null;
      if (timer && !TIMER_ACTIONS.includes(timer)) throw new Error(`timer must be one of: ${TIMER_ACTIONS.join(', ')}`);
      const { error } = await ctx.db
        .from('app_links')
        .upsert({ user_id: userId, habit, timer, created_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
      return true;
    },

    // Returns the waiting link, if any, and removes it so it runs only once.
    takeAppLink: async (_: unknown, __: unknown, ctx: GraphQLContext) => {
      const userId = requireUser(ctx);
      const { data, error } = await ctx.db
        .from('app_links')
        .delete()
        .eq('user_id', userId)
        .select('habit, timer, created_at');
      if (error) throw new Error(error.message);
      const row = (data as LinkRow[] | null)?.[0];
      if (!row || Date.now() - Date.parse(row.created_at) > LINK_TTL_MS) return null;
      return { habit: row.habit, timer: row.timer };
    },
  },
};
