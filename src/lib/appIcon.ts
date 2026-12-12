// Home-screen icon in the user's theme colors.
//
// An installed web app's icon is captured when it's added to the home screen and
// can't be changed by the page afterwards. So the page keeps the icon it would
// install up to date: an apple-touch-icon (what iOS uses) and, when custom
// colors are set, a manifest with matching PNG icons (what Android/desktop
// Chrome use). "Update app icon" in Settings then walks the user through
// re-adding the app so the new icon is picked up.
import { writable } from 'svelte/store';
import { generateIconSvg, type IconTheme } from './icon';
import type { AppSettings } from './settings';
import { resolveThemeMode } from '../stores/theme';

// The icon follows the app's look right now: its accent hue, its background
// tint, and light / dark / true-black mode.
export function iconTheme(s: Pick<AppSettings, 'mainColor' | 'accentColor' | 'themeMode' | 'oled'>): IconTheme {
  const resolved = resolveThemeMode(s.themeMode);
  return {
    mainColor: s.mainColor,
    accentColor: s.accentColor,
    mode: resolved === 'dark' ? (s.oled ? 'oled' : 'dark') : 'light',
  };
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Renders the SVG to a square PNG data URL (iOS and app manifests need PNGs).
async function rasterize(svg: string, size: number, fullBleed = false): Promise<string> {
  // Home-screen icons get their corners masked by the OS, so fill the square.
  const src = fullBleed ? svg.replace(/(<rect[^>]*?)\s+rx="[^"]*"/, '$1') : svg;
  const img = new Image();
  img.decoding = 'async';
  img.src = svgDataUrl(src);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(img, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

function setLink(rel: string, href: string, attrs: Record<string, string> = {}) {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.rel = rel;
    document.head.appendChild(el);
  }
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (el.href !== href) el.href = href;
}

const STATIC_MANIFEST = '/manifest.json';
let lastKey = '';

export async function applyAppIcon(t: IconTheme): Promise<void> {
  if (typeof document === 'undefined') return;
  const key = `${t.mainColor ?? ''}|${t.accentColor ?? ''}|${t.mode}`;
  if (key === lastKey) return;
  lastKey = key;
  const svg = generateIconSvg(t);

  // Tab icon. Set here rather than in <svelte:head>: hydration keeps the
  // server-rendered href, which only knows the default look.
  setLink('icon', svgDataUrl(svg), { type: 'image/svg+xml' });

  setLink('apple-touch-icon', await rasterize(svg, 180, true), { sizes: '180x180' });

  // The default look (light, no custom colors) is what the static manifest's
  // icons show, so it keeps the plain static manifest.
  if (!t.mainColor && !t.accentColor && t.mode === 'light') {
    setLink('manifest', STATIC_MANIFEST);
    return;
  }
  const res = await fetch(STATIC_MANIFEST);
  const base = await res.json();
  const origin = location.origin;
  const [icon192, icon512] = await Promise.all([rasterize(svg, 192, true), rasterize(svg, 512, true)]);
  if (key !== lastKey) return; // colors changed again meanwhile
  const manifest = {
    ...base,
    // A data: manifest has no URL of its own to resolve against, so every
    // URL is absolute. Same id/start_url as the static manifest = same app.
    id: new URL(base.id ?? base.start_url, origin).href,
    start_url: new URL(base.start_url, origin).href,
    scope: new URL(base.scope ?? '/', origin).href,
    icons: [
      { src: icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
  setLink('manifest', `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`);
}

// --- Install prompt (Android / desktop Chrome, Edge) ---

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const installPrompt = writable<BeforeInstallPromptEvent | null>(null);

let captureStarted = false;
export function captureInstallPrompt(): void {
  if (captureStarted || typeof window === 'undefined') return;
  captureStarted = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for the Settings button instead of the browser's banner
    installPrompt.set(e as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => installPrompt.set(null));
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
