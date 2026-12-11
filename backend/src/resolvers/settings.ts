import type { GraphQLContext } from '../context.js';
import { toGlobalId } from '../ids.js';

interface SettingsRow {
  user_id: string;
  reset_time: string | null;
  theme_mode: string | null;
  oled: boolean | null;
  accent_color: string | null;
  main_color: string | null;
  launch_screen: string | null;
  start_of_week?: number | null;
  updated_at: string | null;
}

function toSettings(row: SettingsRow) {
  return {
    userId: toGlobalId('User', row.user_id),
    resetTime: row.reset_time,
    themeMode: row.theme_mode,
    oled: row.oled ?? false,
    accentColor: row.accent_color,
    mainColor: row.main_color,
    launchScreen: row.launch_screen,
    startOfWeek: row.start_of_week ?? null,
    updatedAt: row.updated_at,
  };
}

export const settingsResolvers = {
  Query: {
    settings: async (_: unknown, __: unknown, ctx: GraphQLContext) => {
      if (!ctx.userId) throw new Error('Unauthorized');
      const { data, error } = await ctx.db.from('user_settings').select('*').eq('user_id', ctx.userId).single();
      if (error) return null;
      return toSettings(data as SettingsRow);
    },
  },

  Mutation: {
    upsertSettings: async (_: unknown, args: { input: Record<string, unknown> }, ctx: GraphQLContext) => {
      if (!ctx.userId) throw new Error('Unauthorized');
      const updates: Record<string, unknown> = { user_id: ctx.userId, updated_at: new Date().toISOString() };
      if (args.input.resetTime !== undefined) updates.reset_time = args.input.resetTime;
      if (args.input.themeMode !== undefined) updates.theme_mode = args.input.themeMode;
      if (args.input.oled !== undefined) updates.oled = args.input.oled;
      if (args.input.accentColor !== undefined) updates.accent_color = args.input.accentColor;
      if (args.input.mainColor !== undefined) updates.main_color = args.input.mainColor;
      if (args.input.launchScreen !== undefined) updates.launch_screen = args.input.launchScreen;
      if (args.input.startOfWeek !== undefined && args.input.startOfWeek !== null) {
        const sow = Number(args.input.startOfWeek);
        if (!Number.isInteger(sow) || sow < 0 || sow > 6) throw new Error('startOfWeek must be 0 (Sunday) to 6 (Saturday)');
        updates.start_of_week = sow;
      }
      let { data, error } = await ctx.db.from('user_settings').upsert(updates).select('*').single();
      if (error && 'start_of_week' in updates && /start_of_week/.test(error.message)) {
        // Column not migrated yet: save everything else rather than failing.
        delete updates.start_of_week;
        ({ data, error } = await ctx.db.from('user_settings').upsert(updates).select('*').single());
      }
      if (error) throw new Error(error.message);
      return toSettings(data as SettingsRow);
    },
  },
};
