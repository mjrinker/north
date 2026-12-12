<script lang="ts">
  import Icon from '@iconify/svelte';
  import { onMount } from 'svelte';
  import type { HabitCategory, TimerSounds } from '../types';
  import { BUILT_IN_SOUNDS, listCustomSounds, addCustomSound, playSound } from '../lib/sounds';
  import { formatDurationLabel } from '../lib/duration';

  let {
    sounds = $bindable<TimerSounds>({}),
    standard,
    target = null,
    category = 'build',
  }: { sounds: TimerSounds; standard: number; target?: number | null; category?: HabitCategory } = $props();

  let open = $state(Object.keys(sounds ?? {}).length > 0);
  let custom = $state<{ id: string; name: string }[]>([]);
  let uploadError = $state('');
  let fileInput = $state<HTMLInputElement>();
  let pendingKey: 'standard' | 'target' | 'beforeStandard' | 'beforeTarget' | null = null;

  onMount(async () => {
    custom = await listCustomSounds();
  });

  const UPLOAD = '__upload__';
  let isBreak = $derived(category === 'break');
  let hasTarget = $derived(target != null && target > 0);
  let names = $derived(
    isBreak
      ? { standard: 'limit', target: 'stricter limit' }
      : { standard: 'minimum', target: 'stretch goal' }
  );

  // The id stored for each event; '' = off.
  function current(key: 'standard' | 'target' | 'beforeStandard' | 'beforeTarget'): string {
    const v = sounds[key];
    return (typeof v === 'string' ? v : v?.sound) ?? '';
  }

  function setSound(key: 'standard' | 'target' | 'beforeStandard' | 'beforeTarget', id: string) {
    if (id === UPLOAD) {
      pendingKey = key;
      fileInput?.click();
      return;
    }
    const next: TimerSounds = { ...sounds };
    if (key === 'standard' || key === 'target') {
      if (id) next[key] = id;
      else delete next[key];
    } else {
      const prev = next[key];
      if (id) next[key] = { sound: id, seconds: prev?.seconds ?? 60 };
      else delete next[key];
    }
    sounds = next;
    if (id) void playSound(id);
  }

  function setSeconds(key: 'beforeStandard' | 'beforeTarget', value: number) {
    const prev = sounds[key];
    if (!prev) return;
    sounds = { ...sounds, [key]: { ...prev, seconds: Math.max(1, Math.round(value) || 1) } };
  }

  async function onFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    uploadError = '';
    if (!file || !pendingKey) return;
    try {
      const added = await addCustomSound(file);
      custom = await listCustomSounds();
      setSound(pendingKey, added.id);
    } catch (err) {
      uploadError = err instanceof Error && err.message.includes('MB') ? err.message : "That file couldn't be played. Try an MP3, M4A or WAV.";
    }
    pendingKey = null;
  }

  // Before-points that land at or below zero never play.
  function beforeWarning(key: 'beforeStandard' | 'beforeTarget'): string {
    const v = sounds[key];
    const base = key === 'beforeStandard' ? standard : target ?? 0;
    return v && v.seconds >= base ? `Must be less than the ${key === 'beforeStandard' ? names.standard : names.target} (${formatDurationLabel(base)}).` : '';
  }

  let rows = $derived([
    { key: 'beforeStandard' as const, label: `Before the ${names.standard}`, before: true },
    { key: 'standard' as const, label: `${isBreak ? 'Limit' : 'Minimum'} reached`, before: false },
    ...(hasTarget
      ? [
          { key: 'beforeTarget' as const, label: `Before the ${names.target}`, before: true },
          { key: 'target' as const, label: `${isBreak ? 'Stricter limit' : 'Stretch goal'} reached`, before: false },
        ]
      : []),
  ]);
  let activeCount = $derived(rows.filter(r => current(r.key)).length);
</script>

<div class="sounds-section">
  <button type="button" class="sounds-toggle" onclick={() => open = !open} aria-expanded={open}>
    <span class="sounds-title">Timer sounds</span>
    <span class="sounds-summary">{activeCount ? `${activeCount} on` : 'Off'}</span>
    <span class="sounds-chevron" class:open><Icon icon="mdi:chevron-down" /></span>
  </button>

  {#if open}
    <p class="sounds-hint">Plays while the timer runs, with North open on screen.</p>
    {#each rows as row (row.key)}
      <div class="sound-row">
        <label for="snd-{row.key}">{row.label}</label>
        <div class="sound-controls">
          {#if row.before && current(row.key)}
            <input
              class="seconds"
              type="number"
              inputmode="numeric"
              min="1"
              value={sounds[row.key as 'beforeStandard' | 'beforeTarget']?.seconds ?? 60}
              onchange={(e) => setSeconds(row.key as 'beforeStandard' | 'beforeTarget', Number((e.currentTarget as HTMLInputElement).value))}
              aria-label="Seconds before"
            />
            <span class="unit">sec before</span>
          {/if}
          <select id="snd-{row.key}" value={current(row.key)} onchange={(e) => setSound(row.key, (e.currentTarget as HTMLSelectElement).value)}>
            <option value="">Off</option>
            {#each BUILT_IN_SOUNDS as s (s.id)}
              <option value={s.id}>{s.label}</option>
            {/each}
            {#each custom as s (s.id)}
              <option value={s.id}>{s.name}</option>
            {/each}
            {#if current(row.key).startsWith('custom:') && !custom.some(s => s.id === current(row.key))}
              <option value={current(row.key)}>Custom (not on this device)</option>
            {/if}
            <option value={UPLOAD}>Choose a sound file…</option>
          </select>
          <button type="button" class="play" onclick={() => playSound(current(row.key))} disabled={!current(row.key)} aria-label="Play {row.label} sound">
            <Icon icon="mdi:play" />
          </button>
        </div>
        {#if row.before && beforeWarning(row.key as 'beforeStandard' | 'beforeTarget')}
          <p class="warn">{beforeWarning(row.key as 'beforeStandard' | 'beforeTarget')}</p>
        {/if}
      </div>
    {/each}
    {#if uploadError}<p class="warn" role="alert">{uploadError}</p>{/if}
    <p class="sounds-hint">Sound files stay on this device; other devices play Ding instead.</p>
    <input bind:this={fileInput} type="file" accept="audio/*" hidden onchange={onFile} />
  {/if}
</div>

<style>
  .sounds-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .sounds-toggle {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--tap);
    padding: 0 var(--space-3);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
  }

  .sounds-title {
    font-weight: 500;
  }

  .sounds-summary {
    margin-left: auto;
    color: var(--text-2);
    font-size: var(--text-sm);
  }

  .sounds-chevron {
    display: inline-flex;
    color: var(--text-3);
    transition: transform 0.2s var(--ease);
  }

  .sounds-chevron.open {
    transform: rotate(180deg);
  }

  .sounds-hint {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-2);
  }

  .sound-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sound-row label {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .sound-controls {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .sound-controls select {
    flex: 1;
    min-width: 0;
  }

  .seconds {
    width: 4.5em;
  }

  .unit {
    font-size: var(--text-sm);
    color: var(--text-2);
    white-space: nowrap;
  }

  .play {
    width: 36px;
    height: 36px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--surface);
    color: var(--accent);
    font-size: 20px;
  }

  .play:disabled {
    color: var(--text-3);
  }

  .warn {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--danger);
  }
</style>
