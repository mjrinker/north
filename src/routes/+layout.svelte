<script lang="ts">
  import '../styles/global.css';
  import { get } from 'svelte/store';
  import { appSettings } from '../lib/settings';
  import { normalizeWeekStartOverrides } from '../lib/weekStartOverrides';
  import { applyThemeEffect } from '../stores/theme';
  import { initRemoteLogger } from '../lib/remoteLogger';
  initRemoteLogger();
  import { user } from '../stores/auth';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import ErrorBoundary from '../components/ErrorBoundary.svelte';
  import Icon from '@iconify/svelte';
  import { applyAppIcon, captureInstallPrompt, iconTheme } from '../lib/appIcon';
  import { initTimerSounds, soundsBlocked } from '../lib/timerSounds';
  import { initTimerWakeLock } from '../lib/wakeLock';
  import { initTimerPush } from '../lib/push';
  import { initAppLinks } from '../lib/appLink';
  let { children }: { children: any } = $props();
  let currentUser = $state<any>(null);

  user.subscribe(v => currentUser = v);

  let settings = $state(get(appSettings));

  $effect(() => {
    const unsub = appSettings.subscribe(v => settings = v);
    return unsub;
  });

  // Keep the icon a home-screen install would pick up in the current colors.
  captureInstallPrompt();
  initTimerSounds();
  initTimerWakeLock();
  initTimerPush();
  initAppLinks();
  let icon = $derived(iconTheme(settings));
  $effect(() => {
    const t = icon;
    const timer = setTimeout(() => void applyAppIcon(t).catch(e => console.error('app icon update failed:', e)), 300);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    appSettings.init();
    void normalizeWeekStartOverrides().catch(e => console.error('week-start cleanup failed:', e));
    return applyThemeEffect();
  });

  let currentPath = $state('');
  page.subscribe(p => currentPath = p.url.pathname);

  let launched = $state(false);
  $effect(() => {
    if (!launched && currentPath && settings.launchScreen && currentPath !== settings.launchScreen) {
      if (currentPath === '/') {
        launched = true;
        // Keep any query (e.g. a ?habit= link); habit links always land on Today.
        const search = $page.url.search;
        const target = new URLSearchParams(search).has('habit') ? '/today' : settings.launchScreen;
        goto(target + search, { replaceState: true });
      }
    }
  });

  function isActive(path: string) {
    return currentPath === path || currentPath.startsWith(path + '/');
  }

  const tabs = [
    { href: '/today', label: 'Today', icon: 'mdi:checkbox-marked-circle-outline', activeIcon: 'mdi:checkbox-marked-circle' },
    { href: '/history', label: 'History', icon: 'mdi:calendar-blank-outline', activeIcon: 'mdi:calendar-blank' },
    { href: '/stats', label: 'Stats', icon: 'mdi:chart-box-outline', activeIcon: 'mdi:chart-box' },
  ];

  // Account pages (accountability, admin, settings) all live under the last tab.
  let accountActive = $derived(isActive('/settings') || isActive('/accountability') || isActive('/admin') || isActive('/api-docs') || isActive('/tags') || isActive('/identities'));
</script>

<ErrorBoundary>
  <main class="page-content">
    {@render children()}
  </main>
</ErrorBoundary>

{#if $soundsBlocked}
  <!-- The tap itself unlocks audio (see lib/sounds.ts); the button just asks for one. -->
  <button type="button" class="sound-unlock">
    <Icon icon="mdi:volume-high" />
    Tap to turn on timer sounds
  </button>
{/if}

<nav class="tabbar" aria-label="Primary">
  {#each tabs as tab}
    {@const active = isActive(tab.href)}
    <a href={tab.href} class="tab" class:active aria-current={active ? 'page' : undefined}>
      <Icon icon={active ? tab.activeIcon : tab.icon} />
      <span>{tab.label}</span>
    </a>
  {/each}
  <a href="/settings" class="tab" class:active={accountActive} aria-current={accountActive ? 'page' : undefined}>
    {#if currentUser?.user_metadata?.avatar_url}
      <img src={currentUser.user_metadata.avatar_url} alt="" class="tab-avatar" referrerpolicy="no-referrer" />
    {:else}
      <Icon icon={accountActive ? 'mdi:cog' : 'mdi:cog-outline'} />
    {/if}
    <span>{currentUser ? 'You' : 'Settings'}</span>
  </a>
</nav>

<style>
  .sound-unlock {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom) + var(--space-3));
    z-index: 45;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 10px 16px;
    border: none;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-contrast);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
    cursor: pointer;
  }

  .page-content {
    min-height: 100dvh;
    padding-top: env(safe-area-inset-top);
    padding-bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom) + var(--space-4));
  }

  .tabbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    height: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
    padding-bottom: env(safe-area-inset-bottom);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: saturate(180%) blur(20px);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    border-top: 0.5px solid var(--separator-strong);
  }

  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--text-3);
    font-size: 10.5px;
    font-weight: 500;
    letter-spacing: 0.01em;
    transition: color 0.15s;
  }

  .tab :global(svg) {
    font-size: 25px;
  }

  .tab.active {
    color: var(--accent);
  }

  .tab-avatar {
    width: 25px;
    height: 25px;
    border-radius: 50%;
    object-fit: cover;
    opacity: 0.85;
  }

  .tab.active .tab-avatar {
    opacity: 1;
    box-shadow: 0 0 0 2px var(--accent);
  }
</style>
