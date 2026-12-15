// Timer sounds. The built-in sounds are synthesized with the Web Audio API (no
// audio files to ship or license); custom sounds are audio files the user
// uploads, kept on this device in IndexedDB.
//
// A sound is referenced by id: one of BUILT_IN_SOUNDS, or 'custom:<uuid>'.
import { openDB, type IDBPDatabase } from 'idb';
import { writable } from 'svelte/store';

export const BUILT_IN_SOUNDS = [
  { id: 'alarm', label: 'Alarm' },
  { id: 'factory', label: 'Factory alarm' },
  { id: 'horn', label: 'Goal horn' },
  { id: 'blip', label: 'Short blip' },
  { id: 'ding', label: 'Ding' },
  { id: 'success', label: 'Success' },
] as const;

export type BuiltInSoundId = (typeof BUILT_IN_SOUNDS)[number]['id'];

// Used when a custom sound isn't on this device (it was added on another one).
const FALLBACK: BuiltInSoundId = 'ding';

// ---- Audio context ----

let ctx: AudioContext | null = null;

// Whether sound can play right now. Browsers keep audio off until the page
// has been tapped, so a timer started from a Shortcut or link (no tap) can't
// play until one happens; the app shows a "turn on sounds" button meanwhile.
export const audioReady = writable(false);

function createContext(): AudioContext | null {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const c = new AC();
  c.addEventListener('statechange', () => {
    if (c === ctx) audioReady.set(c.state === 'running');
  });
  audioReady.set(c.state === 'running');
  return c;
}

// The current context, if a tap has created one. Never created outside a
// tap: on iOS a context made without one (e.g. when a Shortcut opens the
// app, possibly before it's even in front) can stay silent for good, even
// after a later tap resumes it.
function audio(): AudioContext | null {
  return typeof window === 'undefined' ? null : ctx;
}

// Not running covers 'suspended' (never unlocked) and Safari's 'interrupted'
// (the app went to the background, a call came in), which needs a resume too.
async function wake(c: AudioContext): Promise<void> {
  if (c.state !== 'running') await c.resume().catch(() => {});
}

// Browsers only allow audio after a user gesture. On every tap until sound
// is running, start a fresh context inside the tap (always allowed, unlike
// reviving one that was created or interrupted outside it), so sounds can
// play later from a timer with no tap of their own.
let unlockInstalled = false;
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const unlock = () => {
    if (ctx?.state === 'running') return;
    const old = ctx;
    ctx = createContext();
    if (old) void old.close().catch(() => {});
    const c = ctx;
    if (!c) return;
    void wake(c);
    // iOS also wants a sound actually started inside the gesture.
    const buf = c.createBuffer(1, 1, 22050);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    src.start(0);
  };
  for (const ev of ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown']) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }
  // Coming back to the app: Safari leaves the audio 'interrupted'. Resuming
  // without a tap often works; otherwise the next tap starts a fresh one.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx) void wake(ctx);
  });
}

// ---- Synthesis helpers ----

function tone(
  c: BaseAudioContext,
  out: AudioNode,
  { type = 'sine', freq, start, dur, gain = 0.3, attack = 0.005, release = 0.05, endFreq }: {
    type?: OscillatorType; freq: number; start: number; dur: number; gain?: number; attack?: number; release?: number; endFreq?: number;
  },
) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq) osc.frequency.linearRampToValueAtTime(endFreq, start + dur);
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + attack);
  g.gain.setValueAtTime(gain, Math.max(start + attack, start + dur - release));
  g.gain.linearRampToValueAtTime(0, start + dur);
  osc.connect(g).connect(out);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

// Struck-bell partials with exponential decay.
function bell(c: BaseAudioContext, out: AudioNode, freq: number, start: number, dur: number, gain = 0.25) {
  for (const [ratio, amp] of [[1, 1], [2.76, 0.4], [5.4, 0.18], [8.93, 0.08]] as const) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain * amp, start + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur / ratio ** 0.5);
    osc.connect(g).connect(out);
    osc.start(start);
    osc.stop(start + dur);
  }
}

const SYNTHS: Record<BuiltInSoundId, (c: BaseAudioContext, out: AudioNode, t: number) => number> = {
  // Digital alarm clock: three bursts of four quick beeps.
  alarm(c, out, t) {
    for (let burst = 0; burst < 3; burst++) {
      for (let i = 0; i < 4; i++) {
        tone(c, out, { type: 'square', freq: 1046, start: t + burst * 0.75 + i * 0.12, dur: 0.07, gain: 0.12, release: 0.01 });
      }
    }
    return 2.2;
  },
  // Industrial siren: a rising sawtooth whoop, three times.
  factory(c, out, t) {
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200;
    lp.connect(out);
    for (let i = 0; i < 3; i++) {
      tone(c, lp, { type: 'sawtooth', freq: 380, endFreq: 920, start: t + i * 0.8, dur: 0.7, gain: 0.16, attack: 0.03, release: 0.12 });
    }
    return 2.4;
  },
  // Arena goal horn: a long, brassy low chord with a little vibrato.
  horn(c, out, t) {
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1500;
    lp.Q.value = 2;
    lp.connect(out);
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = 5;
    lfoGain.gain.value = 2.5;
    lfo.connect(lfoGain);
    lfo.start(t);
    lfo.stop(t + 2.7);
    for (const f of [146.8, 185, 220, 293.7]) {
      for (const detune of [-4, 4]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = f;
        osc.detune.value = detune;
        lfoGain.connect(osc.frequency);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.045, t + 0.08);
        g.gain.setValueAtTime(0.045, t + 2.3);
        g.gain.linearRampToValueAtTime(0, t + 2.6);
        osc.connect(g).connect(lp);
        osc.start(t);
        osc.stop(t + 2.7);
      }
    }
    return 2.7;
  },
  blip(c, out, t) {
    tone(c, out, { freq: 1318, start: t, dur: 0.09, gain: 0.25, release: 0.04 });
    return 0.12;
  },
  ding(c, out, t) {
    bell(c, out, 1046.5, t, 1.8);
    return 1.8;
  },
  // Rising major arpeggio ending on a held chime.
  success(c, out, t) {
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((f, i) => tone(c, out, { type: 'triangle', freq: f, start: t + i * 0.1, dur: 0.14, gain: 0.2, release: 0.05 }));
    bell(c, out, 1046.5, t + 0.3, 1.2, 0.22);
    tone(c, out, { type: 'triangle', freq: 1046.5, start: t + 0.3, dur: 0.5, gain: 0.15, release: 0.3 });
    return 1.5;
  },
};

// Schedules a built-in sound on any context (also an OfflineAudioContext, for
// rendering); returns its length in seconds.
export function synthesize(c: BaseAudioContext, out: AudioNode, id: BuiltInSoundId, at = 0): number {
  const level = c.createGain();
  level.gain.value = LEVEL[id];
  level.connect(out);
  return SYNTHS[id](c, level, at);
}

// Brings each sound to a similar, phone-speaker-friendly peak (~0.7).
const LEVEL: Record<BuiltInSoundId, number> = {
  alarm: 6, factory: 4.4, horn: 3.2, blip: 3, ding: 2, success: 2.5,
};

export function isBuiltIn(id: string): id is BuiltInSoundId {
  return BUILT_IN_SOUNDS.some(s => s.id === id);
}

// ---- Custom sounds (this device only) ----

export interface CustomSound {
  id: string; // 'custom:<uuid>'
  name: string;
  data: Blob;
}

export const MAX_CUSTOM_SOUND_BYTES = 3 * 1024 * 1024;

let dbPromise: Promise<IDBPDatabase> | null = null;
function soundsDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB('north_sounds', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sounds')) db.createObjectStore('sounds', { keyPath: 'id' });
      },
      terminated() { dbPromise = null; },
    }).catch(e => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

export async function listCustomSounds(): Promise<{ id: string; name: string }[]> {
  try {
    const all = (await (await soundsDB()).getAll('sounds')) as CustomSound[];
    return all.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function addCustomSound(file: File): Promise<{ id: string; name: string }> {
  if (file.size > MAX_CUSTOM_SOUND_BYTES) throw new Error('That file is over 3 MB. Pick a shorter clip.');
  // Check it decodes before keeping it (an offline context needs no tap).
  await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer());
  const sound: CustomSound = {
    id: 'custom:' + crypto.randomUUID(),
    name: file.name.replace(/\.[^.]+$/, '') || 'Custom sound',
    data: file,
  };
  await (await soundsDB()).put('sounds', sound);
  return { id: sound.id, name: sound.name };
}

const decoded = new Map<string, AudioBuffer>();

async function customBuffer(c: AudioContext, id: string): Promise<AudioBuffer | null> {
  const cached = decoded.get(id);
  if (cached) return cached;
  try {
    const s = (await (await soundsDB()).get('sounds', id)) as CustomSound | undefined;
    if (!s) return null;
    const buf = await c.decodeAudioData(await s.data.arrayBuffer());
    decoded.set(id, buf);
    return buf;
  } catch {
    return null;
  }
}

// ---- Playback ----

let current: { stop: () => void } | null = null;

// A sound that couldn't start within this long after it was due (the app
// was in the background, audio was still locked) is dropped rather than
// played late, e.g. the moment the app is reopened to stop the timer.
const MAX_LATE_MS = 1500;

// Cuts off the timer sound that's playing, if any (the timer was paused,
// stopped or reset).
export function stopSound(): void {
  current?.stop();
  current = null;
}

// Plays a sound by id, cutting off whatever timer sound is still playing.
export async function playSound(id: string | undefined | null, opts: { dueAt?: number } = {}): Promise<void> {
  if (!id) return;
  const c = audio();
  if (!c) return;
  const dueAt = opts.dueAt ?? Date.now();
  await Promise.race([wake(c), new Promise(r => setTimeout(r, MAX_LATE_MS))]);
  if (c.state !== 'running' || Date.now() - dueAt > MAX_LATE_MS) return;
  current?.stop();

  const out = c.createGain();
  out.gain.value = 1;
  out.connect(c.destination);
  current = { stop: () => { try { out.gain.setTargetAtTime(0, c.currentTime, 0.02); setTimeout(() => out.disconnect(), 200); } catch {} } };

  if (id.startsWith('custom:')) {
    const buf = await customBuffer(c, id);
    if (buf) {
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      src.start();
      return;
    }
    id = FALLBACK;
  }
  if (isBuiltIn(id)) synthesize(c, out, id, c.currentTime + 0.02);
}
