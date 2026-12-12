import type { Schedule } from './schedule';

export type HabitType = 'binary' | 'quantity' | 'duration';
export type HabitStatus = 'active' | 'paused' | 'archived' | 'deleted';
export type TimeSlot = 'morning' | 'afternoon' | 'evening';

export interface DependsOn {
  habitIds: string[];
  mode: 'and' | 'or';
}

export type WebhookEvent = 'start' | 'logged' | 'standard_met' | 'target_met' | 'completed';

// Per-event URLs called locally from the device when the corresponding event
// occurs on the habit. Never invoked by the backend.
export interface HabitWebhooks {
  start?: string;
  logged?: string;
  standard_met?: string;
  target_met?: string;
  completed?: string;
}

// iOS Shortcut names run when the corresponding event occurs on the habit, via
// shortcuts://run-shortcut?name=<Name>&input=text&text=<urlEncodedJson>.
export interface HabitShortcuts {
  start?: string;
  logged?: string;
  standard_met?: string;
  target_met?: string;
  completed?: string;
}

export interface Habit {
	id: string;
	title: string;
	description?: string;
	type: HabitType;
	
	// The numeric value required for "Standard" success
	standard: number; 
	// The numeric value for "Target" success (optional)
	target?: number; 
	// The unit of measurement (e.g., "pages", "minutes", "glasses")
	unit: string; 
	
	schedule: Schedule;
	metadata: HabitMetadata;
	
	// Optional dependency: complete this habit only if dependencies are met
	dependsOn?: DependsOn;
	
	// Other habits (same type) that stay in lockstep: logging a value on any of
	// them logs the same value on the rest. Stored symmetrically on every member.
	linkedHabitIds?: string[];
	
	identityId?: string;
	tags: string[];
	
	status: HabitStatus;
	// Optional global sort position used when the user picks custom ordering
	sortOrder?: number;
	// Optional per-event webhooks fired locally when events occur on this habit
	webhooks?: HabitWebhooks;
	// Optional per-event iOS Shortcut names run when events occur on this habit
	shortcuts?: HabitShortcuts;
	createdAt: Date;
	updatedAt: Date;
}

export type HabitCategory = 'build' | 'break';

export interface HabitMetadata {
	color?: string;
	icon?: string;
	emoji?: string;
	category?: HabitCategory;
	// ISO date (YYYY-MM-DD) the habit auto-resumes on/after while paused; undefined = indefinite pause
	pauseUntil?: string;
	// Hidden habits stay active but are hidden from the Today view until revealed
	hidden?: boolean;
	remindersEnabled: boolean;
	reminderAdvanceMinutes: number;
	streakFreezeDays: number;
	allowBackdating: boolean;
	// quick log-step amounts: count for quantity habits, seconds for duration habits
	// (older entries are bare numbers; newer ones can carry a label)
	quickSteps?: (number | { value: number; label?: string })[];
	externalIds?: Record<string, string>;
	// Duration habits: sounds the running timer plays (see lib/timerSounds.ts)
	timerSounds?: TimerSounds;
}

// Sound ids are built-in ('alarm', 'ding', …) or 'custom:<uuid>'; unset = off.
export interface TimerSounds {
	standard?: string;
	target?: string;
	beforeStandard?: { sound?: string; seconds: number };
	beforeTarget?: { sound?: string; seconds: number };
}