import type { Protocol } from '@mattervault/shared';
import { Platform } from 'react-native';

/**
 * The web app's dark palette, so a code looks the same in the browser, on the phone and on
 * the Print sheet. Values match the Tailwind colors the web app uses.
 */
export const colors = {
  background: '#0b0f18',
  backgroundDeep: '#05070b',
  surface: '#121826',
  surfaceRaised: '#1a2234',
  menu: '#1c2538',
  menuPressed: '#2a3550',
  border: '#263148',
  borderStrong: '#334061',
  text: '#f1f5f9',
  textSoft: '#cbd5e1',
  textMuted: '#94a3b8',
  textFaint: '#64748b',
  blue: '#2563eb',
  blueText: '#60a5fa',
  blueTint: 'rgba(59,130,246,0.15)',
  green: '#34d399',
  greenTint: 'rgba(52,211,153,0.15)',
  amber: '#fbbf24',
  amberTint: 'rgba(245,158,11,0.15)',
  red: '#f87171',
  redTint: 'rgba(239,68,68,0.12)',
  ink: '#0f172a',
  paper: '#ffffff',
} as const;

/** The protocol badges (MATTER / HOMEKIT / Z-WAVE) from the web app's cards. */
export const protocolBadge: Record<Protocol, { text: string; background: string; label: string }> = {
  matter: { text: '#6ee7b7', background: 'rgba(52,211,153,0.14)', label: 'MATTER' },
  homekit: { text: '#fdba74', background: 'rgba(251,146,60,0.14)', label: 'HOMEKIT' },
  zwave: { text: '#c4b5fd', background: 'rgba(167,139,250,0.16)', label: 'Z-WAVE' },
};

export const fonts = {
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
};

export const radius = { sm: 8, md: 12, lg: 16, xl: 18 } as const;
