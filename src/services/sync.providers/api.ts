// src/services/sync.providers/api.ts
// SyncProvider backed by the north-api GraphQL backend.

import type { SyncProvider, SyncResult } from '../../types';
import type { Habit, HabitEntry, HabitNote, Identity } from '../../types';
import { habitsStore } from '../../stores/habits';
import { entriesStore } from '../../stores/entries';
import { identitiesStore } from '../../stores/identities';
import { notesStore } from '../../stores/notes';
import { appSettings, type AppSettings } from '../../lib/settings';
import { get } from 'svelte/store';
import { gql, ApiError, getToken } from '../../lib/api';
import { encodeId, decodeId } from '../../lib/globalId';
import { getLastSyncedAt } from '../syncState';

const HABIT_FIELDS = `id title description type standard target unit schedule metadata dependsOn linkedHabitIds identityId tags status sortOrder createdAt updatedAt`;
const ENTRY_FIELDS = `id habitId date value standardMet targetMet notes updatedAt`;
const NOTE_FIELDS = `id habitId habitIds date content status createdAt`;
const IDENTITY_FIELDS = `id name description goals createdAt`;

function toDate(v: string | null | undefined): Date {
  return v ? new Date(v) : new Date();
}

function isMissingError(e: unknown): boolean {
  if (e instanceof ApiError) {
    return /multiple \(or no\) rows/i.test(e.message) || /no rows/i.test(e.message);
  }
  return false;
}

function toApiHabitInput(h: Habit) {
  return {
    title: h.title,
    description: h.description ?? null,
    type: h.type,
    standard: h.standard,
    target: h.target ?? null,
    unit: h.unit,
    schedule: h.schedule,
    metadata: { ...h.metadata, webhooks: h.webhooks, shortcuts: h.shortcuts },
    identityId: h.identityId ? encodeId('Identity', h.identityId) : null,
    dependsOn: h.dependsOn
      ? { ...h.dependsOn, habitIds: (h.dependsOn.habitIds ?? []).map(hid => encodeId('Habit', hid)) }
      : null,
    linkedHabitIds: (h.linkedHabitIds ?? []).map(hid => encodeId('Habit', hid)),
    tags: h.tags ?? [],
    status: h.status,
    sortOrder: h.sortOrder ?? null,
  };
}

function mergeMetadata(local: any, server: any) {
  const meta = { ...server };
  for (const key of ['color', 'icon', 'emoji', 'category', 'webhooks', 'shortcuts']) {
    if (!meta[key] && local?.[key]) meta[key] = local[key];
  }
  return meta;
}

function fromApiHabit(h: any): Habit {
  const schedule = h.schedule && typeof h.schedule === 'object' ? { ...h.schedule } : h.schedule;
  if (schedule?.startDate) schedule.startDate = toDate(schedule.startDate);
  if (schedule?.endDate) schedule.endDate = toDate(schedule.endDate);
  const dependsOn = h.dependsOn && typeof h.dependsOn === 'object' && Array.isArray(h.dependsOn.habitIds)
    ? { ...h.dependsOn, habitIds: (h.dependsOn.habitIds as string[]).map(decodeId) }
    : h.dependsOn;
  return {
    id: decodeId(h.id),
    title: h.title,
    description: h.description ?? undefined,
    type: h.type,
    standard: h.standard,
    target: h.target ?? undefined,
    unit: h.unit,
    schedule,
    metadata: h.metadata ?? { remindersEnabled: false, reminderAdvanceMinutes: 30, streakFreezeDays: 0, allowBackdating: false },
    webhooks: h.metadata?.webhooks,
    shortcuts: h.metadata?.shortcuts,
    dependsOn,
    linkedHabitIds: Array.isArray(h.linkedHabitIds) ? (h.linkedHabitIds as string[]).map(decodeId) : undefined,
    identityId: h.identityId ? decodeId(h.identityId) : undefined,
    tags: h.tags ?? [],
    status: h.status ?? 'active',
    createdAt: toDate(h.createdAt),
    updatedAt: toDate(h.updatedAt),
    ...(h.sortOrder != null ? { sortOrder: h.sortOrder } : {}),
  };
}

function fromApiEntry(e: any): HabitEntry {
  return {
    id: decodeId(e.id),
    habitId: decodeId(e.habitId),
    date: e.date,
    value: e.value,
    standardMet: e.standardMet,
    targetMet: e.targetMet,
    notes: e.notes ?? undefined,
    updatedAt: toDate(e.updatedAt),
  };
}

function fromApiNote(n: any): HabitNote {
  return {
    id: decodeId(n.id),
    habitId: decodeId(n.habitId),
    habitIds: (Array.isArray(n.habitIds) && n.habitIds.length ? n.habitIds : [n.habitId]).map(decodeId),
    date: n.date,
    content: n.content ?? '',
    createdAt: toDate(n.createdAt),
    status: n.status ?? 'active',
  };
}

function fromApiIdentity(i: any): Identity {
  return {
    id: decodeId(i.id),
    name: i.name,
    description: i.description ?? undefined,
    goals: i.goals ?? [],
    createdAt: toDate(i.createdAt),
  };
}

class ApiSyncProvider implements SyncProvider {
  providerId = 'api';

  isAvailable(): Promise<boolean> {
    return Promise.resolve(!!getToken());
  }

  async saveRecord(collection: string, _id: string, data: any): Promise<void> {
    switch (collection) {
      case 'habits':
        return this.upsertHabit(data);
      case 'entries':
        return this.upsertEntry(data);
      case 'notes':
        if (data.status === 'deleted') return this.deleteNote(data.id);
        return this.upsertNote(data);
      case 'identities':
        return this.upsertIdentity(data);
      case 'settings':
        return this.upsertSettings(data);
    }
  }

  async getRecord(): Promise<any> {
    return undefined;
  }

  async deleteRecord(collection: string, id: string): Promise<void> {
    switch (collection) {
      case 'habits':
        try {
          await gql(`mutation ($id: ID!) { deleteHabit(id: $id) }`, { id: encodeId('Habit', id) });
        } catch (e) {
          if (!isMissingError(e)) throw e;
        }
        break;
      case 'identities':
        try {
          await gql(`mutation ($id: ID!) { deleteIdentity(id: $id) }`, { id: encodeId('Identity', id) });
        } catch (e) {
          if (!isMissingError(e)) throw e;
        }
        break;
      case 'notes':
        await this.deleteNote(id);
        break;
    }
  }

  private async upsertHabit(h: Habit): Promise<void> {
    await gql(
      `mutation ($id: ID!, $input: UpdateHabitInput!) { upsertHabit(id: $id, input: $input) { id } }`,
      { id: encodeId('Habit', h.id), input: toApiHabitInput(h) },
    );
  }

  private async upsertEntry(e: HabitEntry): Promise<void> {
    await gql(
      `mutation ($input: UpsertEntryInput!) {
         upsertEntry(input: $input) { id }
       }`,
      {
        input: {
          habitId: encodeId('Habit', e.habitId),
          date: e.date,
          value: e.value,
          standardMet: e.standardMet,
          targetMet: e.targetMet,
          notes: e.notes ?? null,
        },
      },
    );
  }

  private async upsertNote(n: HabitNote): Promise<void> {
    await gql(
      `mutation ($input: AddNoteInput!) {
         addNote(input: $input) { id }
       }`,
      {
        input: {
          id: encodeId('HabitNote', n.id),
          habitId: encodeId('Habit', n.habitId),
          date: n.date,
          content: n.content,
          habitIds: (n.habitIds?.length ? n.habitIds : [n.habitId]).map(hid => encodeId('Habit', hid)),
        },
      },
    );
  }

  private async deleteNote(id: string): Promise<void> {
    try {
      await gql(`mutation ($id: ID!) { deleteNote(id: $id) }`, { id: encodeId('HabitNote', id) });
    } catch (e) {
      if (!isMissingError(e)) throw e;
    }
  }

  private async upsertIdentity(i: Identity): Promise<void> {
    await gql(
      `mutation ($id: ID!, $name: String!, $description: String, $goals: [String!]) {
         upsertIdentity(id: $id, name: $name, description: $description, goals: $goals) { id }
       }`,
      { id: encodeId('Identity', i.id), name: i.name, description: i.description ?? null, goals: i.goals ?? [] },
    );
  }

  private async upsertSettings(s: AppSettings): Promise<void> {
    const input: Record<string, unknown> = {
      resetTime: s.resetTime,
      themeMode: s.themeMode,
      oled: s.oled,
      accentColor: s.accentColor || null,
      mainColor: s.mainColor || null,
      launchScreen: s.launchScreen,
      startOfWeek: s.startOfWeek,
    };
    const mutation = `mutation ($input: UpsertSettingsInput!) {
         upsertSettings(input: $input) { userId }
       }`;
    try {
      await gql(mutation, { input });
    } catch (e) {
      // An API deployed before startOfWeek existed rejects the field: save the rest.
      if (!/startOfWeek/.test(String((e as Error)?.message ?? ''))) throw e;
      delete input.startOfWeek;
      await gql(mutation, { input });
    }
  }

  async uploadAll(opts?: { since?: Date | null }): Promise<SyncResult> {
    const start = new Date();
    if (!getToken()) return { lastSynced: start, status: 'error', conflicts: [] };
    const sinceMs = opts?.since ? opts.since.getTime() : null;
    try {
      const habits = get(habitsStore);
      const entries = get(entriesStore);
      const identities = get(identitiesStore);
      const notes = get(notesStore);
      const settings = get(appSettings);

      // Don't let a stale device's copy clobber a newer server row (e.g. a habit
      // reordered on another device). Fetch the server's updatedAt per habit and
      // only upload a habit when the local copy is strictly newer.
      const serverHabitTs = new Map<string, Date>();
      try {
        const res = await gql<{ habits: { id: string; updatedAt: string }[] }>(
          `query { habits { id updatedAt } }`,
          undefined,
          { auth: true },
        );
        for (const { id, updatedAt } of res.habits ?? []) {
          const ts = toDate(updatedAt);
          if (ts) serverHabitTs.set(decodeId(id), ts);
        }
      } catch {
        // If the freshness check fails, fall back to uploading everything.
      }
      const pendingHabits = habits.filter(h => {
        const serverTs = serverHabitTs.get(h.id);
        if (!serverTs) return true; // new habit not on the server yet
        if (sinceMs != null && (!h.updatedAt || h.updatedAt.getTime() <= sinceMs)) return false;
        return !h.updatedAt || h.updatedAt > serverTs;
      });

      const dedupedEntries = Array.from(
        entries.reduce((map, e) => {
          const key = `${e.habitId}|${e.date}`;
          const existing = map.get(key);
          if (!existing || e.updatedAt > existing.updatedAt) map.set(key, e);
          return map;
        }, new Map()).values(),
      );
      const sinceEntries = sinceMs != null
        ? dedupedEntries.filter(e => e.updatedAt.getTime() > sinceMs)
        : dedupedEntries;

      const jobs: Promise<void>[] = [];
      let failed = 0;
      let total = 0;

      // Run dependency-ordered phases so parents exist before children
      // (entries reference habits; habits may reference identities).
      const run = async (phase: Promise<void>[]) => {
        total += phase.length;
        const results = await Promise.allSettled(phase);
        failed += results.filter(r => r.status === 'rejected').length;
      };

      for (const i of identities) jobs.push(this.upsertIdentity(i));

      await run(jobs.splice(0));

      for (const h of pendingHabits) jobs.push(this.upsertHabit(h));
      await run(jobs.splice(0));

      for (const e of sinceEntries) jobs.push(this.upsertEntry(e));
      await run(jobs.splice(0));

      for (const n of notes) {
        if (n.status === 'deleted') jobs.push(this.deleteNote(n.id));
        else jobs.push(this.upsertNote(n));
      }
      await run(jobs.splice(0));

      jobs.push(this.upsertSettings(settings));
      await run(jobs.splice(0));

      if (failed > 0) {
        console.error(`api uploadAll: ${failed}/${total} failed`);
      }

      return { lastSynced: start, status: 'success', conflicts: [] };
    } catch (e) {
      console.error('api uploadAll error:', e);
      return { lastSynced: start, status: 'error', conflicts: [] };
    }
  }

  private async fetchRemoteData(dateFrom?: string | null, dateTo?: string | null) {
    const PAGE_SIZE = 500;

    const [habitRows, noteRows, identityRows, settings] = await Promise.all([
      gql<{ habits: any[] }>(
        `query { habits { ${HABIT_FIELDS} } }`,
        undefined,
        { auth: true },
      ),
      gql<{ notes: any[] }>(
        `query { notes { ${NOTE_FIELDS} } }`,
        undefined,
        { auth: true },
      ),
      gql<{ identities: any[] }>(
        `query { identities { ${IDENTITY_FIELDS} } }`,
        undefined,
        { auth: true },
      ),
      gql<{ settings: any | null }>(
        `query { settings { resetTime themeMode oled accentColor mainColor launchScreen } }`,
        undefined,
        { auth: true },
      ),
    ]).then(([h, n, i, s]) => [h?.habits, n?.notes, i?.identities, s?.settings]);

    // Asked separately so an API deployed before this field existed can't fail
    // the whole refresh.
    if (settings) {
      try {
        const r = await gql<{ settings: { startOfWeek: number | null } | null }>(
          `query { settings { startOfWeek } }`,
          undefined,
          { auth: true },
        );
        settings.startOfWeek = r?.settings?.startOfWeek ?? null;
      } catch {}
    }

    // Fetch all entries in pages. A single `entries` query is silently capped
    // at 1000 rows by the backend, which truncates history for large datasets.
    const entryRows: any[] = [];
    let after: string | null | undefined;
    for (;;) {
      const page = await gql<{
        entriesConnection: {
          nodes: any[];
          pageInfo: { endCursor: string | null; hasNextPage: boolean };
        };
      }>(
        `query EntriesPage($first: Int, $after: String, $dateFrom: String, $dateTo: String) {
          entriesConnection(first: $first, after: $after, dateFrom: $dateFrom, dateTo: $dateTo) {
            nodes { ${ENTRY_FIELDS} }
            pageInfo { endCursor hasNextPage }
          }
        }`,
        { first: PAGE_SIZE, after, dateFrom, dateTo },
        { auth: true },
      );
      entryRows.push(...(page?.entriesConnection?.nodes ?? []));
      const info = page?.entriesConnection?.pageInfo;
      if (!info?.hasNextPage || !info?.endCursor) break;
      after = info.endCursor;
    }

    return { habits: habitRows, entries: entryRows, notes: noteRows, identities: identityRows, settings };
  }

  async downloadAll(opts?: { dateFrom?: string | null; dateTo?: string | null }): Promise<SyncResult> {
    const start = new Date();
    if (!getToken()) return { lastSynced: start, status: 'error', conflicts: [] };
    try {
      const {
        getAllHabits, getAllEntries, getAllIdentities, getAllNotes,
        saveHabit, saveEntry, saveIdentity, saveNote,
      } = await import('../storage');

      const data = await this.fetchRemoteData(opts?.dateFrom ?? null, opts?.dateTo ?? null);

      const localHabits = await getAllHabits();
      const mergedHabits = [...localHabits];
      for (const row of data.habits ?? []) {
        try {
          const h = fromApiHabit(row);
          const idx = mergedHabits.findIndex(x => x.id === h.id);
          if (idx >= 0) {
            const local = mergedHabits[idx];
            // Prefer the local copy when it was updated more recently to avoid
            // clobbering just-saved changes with a lagging server snapshot.
            if (local.updatedAt && (!h.updatedAt || local.updatedAt > h.updatedAt)) continue;
            const meta = mergeMetadata(local.metadata, h.metadata);
            mergedHabits[idx] = {
              ...h,
              metadata: meta,
              webhooks: meta.webhooks,
              shortcuts: meta.shortcuts,
            };
          }
          else mergedHabits.push(h);
        } catch {}
      }
      habitsStore.set(mergedHabits);
      for (const h of mergedHabits) {
        try { await saveHabit(h); } catch {}
      }

      const localEntries = await getAllEntries();
      const mergedByKey = new Map<string, HabitEntry>();
      const keyOf = (e: HabitEntry) => `${e.habitId}|${e.date}`;
      for (const e of localEntries) {
        const key = keyOf(e);
        const existing = mergedByKey.get(key);
        if (!existing || e.updatedAt > existing.updatedAt) mergedByKey.set(key, e);
      }
      for (const row of data.entries ?? []) {
        try {
          const e = fromApiEntry(row);
          const key = keyOf(e);
          const existing = mergedByKey.get(key);
          // Server wins on ties (equal updatedAt) so data migrations that leave
          // updated_at untouched still propagate to the device.
          if (!existing || e.updatedAt >= existing.updatedAt) mergedByKey.set(key, e);
        } catch {}
      }
      const mergedEntries = Array.from(mergedByKey.values());
      entriesStore.set(mergedEntries);
      for (const e of mergedEntries) {
        try { await saveEntry(e); } catch {}
      }

      const localIdentities = await getAllIdentities();
      const mergedIdentities = [...localIdentities];
      for (const row of data.identities ?? []) {
        try {
          const i = fromApiIdentity(row);
          const idx = mergedIdentities.findIndex(x => x.id === i.id);
          if (idx >= 0) mergedIdentities[idx] = i;
          else mergedIdentities.push(i);
        } catch {}
      }
      identitiesStore.set(mergedIdentities);
      for (const i of mergedIdentities) {
        try { await saveIdentity(i); } catch {}
      }

      const localNotes = await getAllNotes();
      const mergedNotes = [...localNotes];
      for (const row of data.notes ?? []) {
        try {
          const n = fromApiNote(row);
          const idx = mergedNotes.findIndex(x => x.id === n.id);
          if (idx >= 0) {
            if (mergedNotes[idx].status !== 'deleted') mergedNotes[idx] = n;
          } else {
            mergedNotes.push(n);
          }
        } catch {}
      }
      notesStore.set(mergedNotes);
      for (const n of mergedNotes) {
        try { await saveNote(n); } catch {}
      }

      if (data.settings) {
        const s = get(appSettings);
        appSettings.set({
          ...s,
          resetTime: data.settings.resetTime ?? s.resetTime,
          themeMode: (data.settings.themeMode as AppSettings['themeMode']) ?? s.themeMode,
          oled: data.settings.oled ?? s.oled,
          accentColor: data.settings.accentColor ?? s.accentColor,
          mainColor: data.settings.mainColor ?? s.mainColor,
          launchScreen: (data.settings.launchScreen as AppSettings['launchScreen']) ?? s.launchScreen,
          startOfWeek: data.settings.startOfWeek ?? s.startOfWeek,
        });
      }

      return { lastSynced: start, status: 'success', conflicts: [] };
    } catch (e) {
      console.error('api downloadAll error:', e);
      return { lastSynced: start, status: 'error', conflicts: [] };
    }
  }

  // Network-first refresh: pulls the full dataset from the server and rewrites
  // the in-memory stores + IndexedDB cache to the server snapshot, while
  // preserving local edits that haven't reached the server yet (LWW merge, same
  // as downloadAll). The local merge baseline is the IndexedDB cache itself
  // (never the in-memory store, which can be empty/stale), so a refresh can
  // never drop data that exists on the device. The cache is rewritten per
  // collection in a single atomic transaction, so subscribers never observe a
  // partially-written or empty cache.
  async replaceAll(): Promise<SyncResult> {
    const start = new Date();
    if (!getToken()) return { lastSynced: start, status: 'error', conflicts: [] };
    try {
      const {
        getAllHabits, getAllEntries, getAllIdentities, getAllNotes,
        replaceAllHabits, replaceAllEntries, replaceAllIdentities, replaceAllNotes,
      } = await import('../storage');

      const data = await this.fetchRemoteData();

      const localHabits = await getAllHabits();
      const mergedHabits = [...localHabits];
      for (const row of data.habits ?? []) {
        try {
          const h = fromApiHabit(row);
          const idx = mergedHabits.findIndex(x => x.id === h.id);
          if (idx >= 0) {
            const local = mergedHabits[idx];
            if (local.updatedAt && (!h.updatedAt || local.updatedAt > h.updatedAt)) continue;
            const meta = mergeMetadata(local.metadata, h.metadata);
            mergedHabits[idx] = { ...h, metadata: meta, webhooks: meta.webhooks, shortcuts: meta.shortcuts };
          } else {
            mergedHabits.push(h);
          }
        } catch {}
      }

      const localEntries = await getAllEntries();
      const mergedByKey = new Map<string, HabitEntry>();
      const keyOf = (e: HabitEntry) => `${e.habitId}|${e.date}`;
      for (const e of localEntries) {
        const key = keyOf(e);
        const existing = mergedByKey.get(key);
        if (!existing || e.updatedAt > existing.updatedAt) mergedByKey.set(key, e);
      }
      for (const row of data.entries ?? []) {
        try {
          const e = fromApiEntry(row);
          const key = keyOf(e);
          const existing = mergedByKey.get(key);
          if (!existing || e.updatedAt >= existing.updatedAt) mergedByKey.set(key, e);
        } catch {}
      }
      const mergedEntries = Array.from(mergedByKey.values());

      const localIdentities = await getAllIdentities();
      const mergedIdentities = [...localIdentities];
      for (const row of data.identities ?? []) {
        try {
          const i = fromApiIdentity(row);
          const idx = mergedIdentities.findIndex(x => x.id === i.id);
          if (idx >= 0) mergedIdentities[idx] = i;
          else mergedIdentities.push(i);
        } catch {}
      }

      const localNotes = await getAllNotes();
      const mergedNotes = [...localNotes];
      for (const row of data.notes ?? []) {
        try {
          const n = fromApiNote(row);
          const idx = mergedNotes.findIndex(x => x.id === n.id);
          if (idx >= 0) {
            if (mergedNotes[idx].status !== 'deleted') mergedNotes[idx] = n;
          } else {
            mergedNotes.push(n);
          }
        } catch {}
      }

      // Habits/entries/notes that exist only on the device were either created
      // since the last sync (keep them, they're still on their way up) or
      // deleted on the server / another device (drop them, or they'd be
      // resurrected).
      // The first refresh after this logic shipped can't trust that local-only
      // records were ever uploaded, so it pushes them up instead of dropping.
      const RECONCILED_KEY = 'north:reconciled-v1';
      let reconciled = false;
      try { reconciled = localStorage.getItem(RECONCILED_KEY) === '1'; } catch {}
      const watermark = reconciled ? getLastSyncedAt() : null;
      const watermarkMs = watermark ? new Date(watermark).getTime() : null;
      const keepLocalOnly = (ts: Date | string | undefined) =>
        watermarkMs == null || !ts || new Date(ts).getTime() > watermarkMs;
      const serverHabitIds = new Set((data.habits ?? []).map((h: any) => decodeId(h.id)));
      const serverEntryKeys = new Set((data.entries ?? []).map((e: any) => `${decodeId(e.habitId)}|${e.date}`));
      // Identities are never dropped: until 2026-10 their upsert always failed
      // server-side, so local-only identities are pushed up instead.
      const serverIdentityIds = new Set((data.identities ?? []).map((i: any) => decodeId(i.id)));
      const unsyncedIdentities = mergedIdentities.filter(i => !serverIdentityIds.has(i.id));
      await Promise.allSettled(unsyncedIdentities.map(i => this.upsertIdentity(i)));
      const serverNoteIds = new Set((data.notes ?? []).map((n: any) => decodeId(n.id)));
      const keptHabits = mergedHabits.filter(h => serverHabitIds.has(h.id) || keepLocalOnly(h.updatedAt));
      const keptEntries = mergedEntries.filter(e => serverEntryKeys.has(keyOf(e)) || keepLocalOnly(e.updatedAt));
      const keptNotes = mergedNotes.filter(n => serverNoteIds.has(n.id) || keepLocalOnly(n.createdAt));
      if (!reconciled) {
        const localOnlyHabits = mergedHabits.filter(h => !serverHabitIds.has(h.id));
        const habitResults = await Promise.allSettled(localOnlyHabits.map(h => this.upsertHabit(h)));
        // Entries/notes whose habit no longer exists anywhere are orphans; skip them.
        const knownHabitIds = new Set(mergedHabits.map(h => h.id));
        const entryResults = await Promise.allSettled(
          mergedEntries
            .filter(e => !serverEntryKeys.has(keyOf(e)) && knownHabitIds.has(e.habitId))
            .map(e => this.upsertEntry(e)),
        );
        const noteResults = await Promise.allSettled(
          mergedNotes
            .filter(n => !serverNoteIds.has(n.id) && n.status !== 'deleted')
            .filter(n => (n.habitIds?.length ? n.habitIds : [n.habitId]).every(id => knownHabitIds.has(id)))
            .map(n => this.upsertNote(n)),
        );
        const failed = [...habitResults, ...entryResults, ...noteResults].filter(r => r.status === 'rejected');
        if (failed.length) console.error(`api reconcile: ${failed.length} local-only records failed to upload`);
        else try { localStorage.setItem(RECONCILED_KEY, '1'); } catch {}
      }

      // Rewrite the cache first (atomically per collection), then publish to
      // the stores so subscribers read a fully consistent IndexedDB.
      // Anything logged on this device after `start` happened while this
      // refresh was in flight and isn't reflected in the snapshot above, so the
      // rewrite keeps the local copy (it's still being pushed up separately).
      const finalHabits = await replaceAllHabits(keptHabits, start);
      const finalEntries = await replaceAllEntries(keptEntries, start);
      await replaceAllIdentities(mergedIdentities);
      const finalNotes = await replaceAllNotes(keptNotes, start);

      habitsStore.set(finalHabits);
      entriesStore.set(finalEntries);
      identitiesStore.set(mergedIdentities);
      notesStore.set(finalNotes);

      if (data.settings) {
        const s = get(appSettings);
        appSettings.set({
          ...s,
          resetTime: data.settings.resetTime ?? s.resetTime,
          themeMode: (data.settings.themeMode as AppSettings['themeMode']) ?? s.themeMode,
          oled: data.settings.oled ?? s.oled,
          accentColor: data.settings.accentColor ?? s.accentColor,
          mainColor: data.settings.mainColor ?? s.mainColor,
          launchScreen: (data.settings.launchScreen as AppSettings['launchScreen']) ?? s.launchScreen,
          startOfWeek: data.settings.startOfWeek ?? s.startOfWeek,
        });
      }

      return { lastSynced: start, status: 'success', conflicts: [] };
    } catch (e) {
      console.error('api replaceAll error:', e);
      return { lastSynced: start, status: 'error', conflicts: [] };
    }
  }
}

export const apiSyncProvider = new ApiSyncProvider();
