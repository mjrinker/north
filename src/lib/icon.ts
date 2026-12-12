function parseColor(color: string): { r: number; g: number; b: number } | null {
  const h = color.trim();
  const hslMatch = h.match(/^hsl\(\s*(\d+)\s*,\s*(\d+)%\s*,\s*(\d+)%\s*\)$/);
  if (hslMatch) {
    const h$ = parseInt(hslMatch[1]) / 360;
    const s = parseInt(hslMatch[2]) / 100;
    const l = parseInt(hslMatch[3]) / 100;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => {
      const k = (n + h$ * 12) % 12;
      return l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    };
    return { r: f(0), g: f(8), b: f(4) };
  }
  const hex = h.replace('#', '');
  if (hex.length >= 6) {
    return {
      r: parseInt(hex.substring(0, 2), 16) / 255,
      g: parseInt(hex.substring(2, 4), 16) / 255,
      b: parseInt(hex.substring(4, 6), 16) / 255,
    };
  }
  if (hex.length === 3) {
    return {
      r: parseInt(hex[0] + hex[0], 16) / 255,
      g: parseInt(hex[1] + hex[1], 16) / 255,
      b: parseInt(hex[2] + hex[2], 16) / 255,
    };
  }
  return null;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h$ = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h$ = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h$ = ((b - r) / d + 2) / 6; break;
      case b: h$ = ((r - g) / d + 4) / 6; break;
    }
  }
  return { h: Math.round(h$ * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

// The icon follows the two colors picked in Settings, whatever the
// light/dark mode: the background tint and the accent.
export interface IconTheme {
  mainColor?: string;   // background tint ('' = none)
  accentColor?: string; // logo hue ('' = the app's default accent)
}

const DEFAULT_ACCENT = '#2b62c9';
const DEFAULT_BG = '#14161a'; // the logo's own background, when no tint is set

// The background tint pulled most of the way toward black (a dark tint) or
// white (a light tint): TINT_SHARE of the tint remains.
const TINT_SHARE = 0.3;

function iconBackground(t: IconTheme): string {
  const rgb = t.mainColor ? parseColor(t.mainColor) : null;
  if (!rgb) return DEFAULT_BG;
  const toward = luminance(t.mainColor!) > 0.179 ? 1 : 0;
  const mix = (c: number) => Math.round((c * TINT_SHARE + toward * (1 - TINT_SHARE)) * 255).toString(16).padStart(2, '0');
  return `#${mix(rgb.r)}${mix(rgb.g)}${mix(rgb.b)}`;
}

function luminance(color: string): number {
  const rgb = parseColor(color);
  if (!rgb) return 0;
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

// The logo's one-hue gradient, lighter at the lower left and darker at the
// upper right, in the accent's hue. Its lightness depends on how light the
// background tint is, so the mark
// always stands out.
function iconGradient(t: IconTheme, bg: string): [string, string] {
  const rgb = parseColor(t.accentColor || DEFAULT_ACCENT) || parseColor(DEFAULT_ACCENT)!;
  const { h, s } = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const sat = Math.min(s, 85);
  // Light backgrounds get a deep gradient, dark ones a bright one, and both
  // ends keep a clear step from the background even when the tint shares
  // the accent's hue.
  const bgRgb = parseColor(bg);
  const bgL = bgRgb ? rgbToHsl(bgRgb.r, bgRgb.g, bgRgb.b).l : 50;
  let light: number, dark: number;
  if (luminance(bg) > 0.2) {
    light = Math.max(Math.min(54, bgL - 24), 30);
    dark = Math.max(light - 30, 8);
  } else {
    dark = Math.min(Math.max(34, bgL + 20), 70);
    light = Math.min(dark + 30, 90);
  }
  return [`hsl(${h}, ${sat}%, ${light}%)`, `hsl(${h}, ${Math.min(sat + 10, 90)}%, ${dark}%)`];
}

// The North mark (three pieces in the 40..216 square of a 256 box) on a
// rounded square. Home-screen renders drop the rounding (the OS masks the
// corners), which is why the rounding sits on the first <rect>.
// Outline stroke width. The outlines run parallel to the band's edges with
// their inner edge a fixed distance from it, so a heavier stroke grows outward
// and the gap to the band stays the same.
const OUTLINE = 6.5;

function outlinePoints(): [string, string] {
  const half = OUTLINE / 2;
  const gap = 12.83 / Math.SQRT2 - 2; // band edge to the outline's inner edge
  const offset = 60 + (gap + half) * Math.SQRT2; // vertical offset of the centerline from the band edge (y = x ± offset)
  const r = (n: number) => +n.toFixed(2);
  const lx = 40 + half;
  const rx = 216 - half;
  return [
    `${r(lx)},226 ${r(lx)},${r(lx + offset)} ${r(226 - offset)},226`,
    `${r(rx)},30 ${r(rx)},${r(rx - offset)} ${r(30 + offset)},30`,
  ];
}

export function generateIconSvg(t: IconTheme): string {
  const bg = iconBackground(t);
  const [from, to] = iconGradient(t, bg);
  const [lower, upper] = outlinePoints();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="56" fill="${bg}"/>
  <defs>
    <linearGradient id="grad" x1="40" y1="216" x2="216" y2="40" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${from}"/>
      <stop offset="1" stop-color="${to}"/>
    </linearGradient>
    <mask id="arrowCut" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <path d="M131 105.8 L148.8 142.2 L131 134.4 L113.2 142.2 Z" fill="#000" stroke="#000" stroke-width="4" stroke-linejoin="round"/>
    </mask>
    <clipPath id="sq"><rect x="40" y="40" width="176" height="176"/></clipPath>
  </defs>
  <g transform="translate(128 128) scale(0.8) translate(-128 -128)">
    <g mask="url(#arrowCut)">
      <path d="M40 68 A28 28 0 0 1 68 40 L100 40 L216 156 L216 188 A28 28 0 0 1 188 216 L156 216 L40 100 Z" fill="url(#grad)"/>
    </g>
    <g clip-path="url(#sq)">
      <polyline points="${lower}" fill="none" stroke="url(#grad)" stroke-width="${OUTLINE}" stroke-linejoin="miter"/>
    </g>
    <g clip-path="url(#sq)">
      <polyline points="${upper}" fill="none" stroke="url(#grad)" stroke-width="${OUTLINE}" stroke-linejoin="miter"/>
    </g>
  </g>
</svg>`;
}

export function iconDataUrl(t: IconTheme): string {
  return `data:image/svg+xml,${encodeURIComponent(generateIconSvg(t))}`;
}
