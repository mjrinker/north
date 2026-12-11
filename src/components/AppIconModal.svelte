<script lang="ts">
  import Modal from './Modal.svelte';
  import { appSettings } from '../lib/settings';
  import { iconDataUrl } from '../lib/icon';
  import { iconColors, installPrompt, isIOS, isStandalone } from '../lib/appIcon';
  import { user } from '../stores/auth';
  import { copyToClipboard } from '../lib/apiKeys';

  let { onClose }: { onClose: () => void } = $props();

  let preview = $derived(iconDataUrl(...iconColors($appSettings)));
  const standalone = isStandalone();
  const ios = isIOS();
  const appUrl = typeof location !== 'undefined' ? location.origin : '';
  let copied = $state(false);
  let installed = $state(false);

  async function install() {
    const p = $installPrompt;
    if (!p) return;
    await p.prompt();
    const { outcome } = await p.userChoice;
    installPrompt.set(null);
    if (outcome === 'accepted') installed = true;
  }

  async function copyUrl() {
    await copyToClipboard(appUrl);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

<Modal {onClose}>
  <h2 class="title">Update app icon</h2>
  <div class="preview">
    <img src={preview} alt="North icon in your colors" width="96" height="96" />
  </div>
  <p class="desc">
    Your home-screen icon is saved when North is added, so it won't change on its own.
    To get this one, add North to your home screen again.
  </p>

  {#if !$user}
    <p class="warn">
      You're not signed in, so your habits are stored only in this copy of the app.
      Sign in first so they come back after reinstalling.
    </p>
  {/if}

  {#if installed}
    <p class="desc">Done. Look for North with its new icon on your home screen or app list.</p>
  {:else if standalone}
    <ol class="steps">
      <li>Open North in your browser{ios ? ' (Safari)' : ''}: <button class="link" onclick={copyUrl}>{copied ? 'Copied' : appUrl.replace(/^https?:\/\//, '')}</button></li>
      <li>Remove the North icon you have now (press and hold it, then remove{ios ? ' → Delete from Home Screen' : ' or uninstall'}).</li>
      <li>In the browser, {ios ? 'tap Share, then Add to Home Screen' : 'open Settings → Update app icon again to install'}.</li>
    </ol>
  {:else if $installPrompt}
    <p class="desc">If you already have North installed, remove that copy first, or you'll end up with two.</p>
    <button class="btn" onclick={install}>Install North</button>
  {:else if ios}
    <ol class="steps">
      <li>Remove the North icon you have now: press and hold it, then Remove App → Delete from Home Screen.</li>
      <li>Here in Safari, tap Share, then Add to Home Screen.</li>
    </ol>
  {:else}
    <ol class="steps">
      <li>Uninstall the North app you have now, if any.</li>
      <li>Reload this page, then come back here, or use your browser's Install app option.</li>
    </ol>
  {/if}

  <div class="actions">
    <button class="btn btn-plain" onclick={onClose}>Close</button>
  </div>
</Modal>

<style>
  .title {
    margin-bottom: var(--space-3);
  }

  .preview {
    display: flex;
    justify-content: center;
    margin-bottom: var(--space-3);
  }

  .preview img {
    border-radius: 22%;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
  }

  .desc {
    color: var(--text-2);
    margin-bottom: var(--space-3);
  }

  .warn {
    color: var(--text);
    background: var(--warning-soft);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
    margin-bottom: var(--space-3);
    font-size: var(--text-sm);
  }

  .steps {
    margin: 0 0 var(--space-4);
    padding-left: 1.2em;
    color: var(--text);
    display: grid;
    gap: var(--space-2);
  }

  .link {
    color: var(--accent);
    font-weight: 600;
    padding: 0;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-2);
  }
</style>
