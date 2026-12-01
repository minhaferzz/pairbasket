import type { PairingCodeDraft, Protocol } from '@mattervault/shared';
import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { PROTOCOL_MONOGRAM, describeCode } from '../lib/codes.js';

/** Tile colours per protocol: border, background, monogram, title. */
const TONE: Record<Protocol, { box: string; mono: string; title: string }> = {
  matter: {
    box: 'border-emerald-500/40 bg-emerald-500/10',
    mono: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400',
    title: 'text-emerald-700 dark:text-emerald-400',
  },
  homekit: {
    box: 'border-orange-500/40 bg-orange-500/10',
    mono: 'bg-orange-500/20 text-orange-700 dark:text-orange-300',
    title: 'text-orange-700 dark:text-orange-300',
  },
  zwave: {
    box: 'border-purple-500/40 bg-purple-500/10',
    mono: 'bg-purple-500/20 text-purple-700 dark:text-purple-300',
    title: 'text-purple-700 dark:text-purple-300',
  },
};

interface CodeTileProps {
  code: Pick<PairingCodeDraft, 'protocol' | 'qrPayload' | 'manualCode'>;
  /** "New": added in this form and saved with it. */
  isNew?: boolean;
  /** A duplicate or other note shown under the code. */
  warning?: string | null;
  /** Change, Remove, or nothing. */
  action?: ReactNode;
  testId?: string;
}

export function CodeTile({ code, isNew, warning, action, testId }: CodeTileProps) {
  const tone = TONE[code.protocol];
  return (
    <div
      className={`flex items-center gap-3 p-3 rounded-xl border ${tone.box} ${isNew ? 'border-dashed' : ''}`}
    >
      <div
        aria-hidden="true"
        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-[11px] font-bold ${tone.mono}`}
      >
        {PROTOCOL_MONOGRAM[code.protocol]}
      </div>
      <div className="min-w-0 flex-1">
        <div className={`font-semibold flex flex-wrap items-center gap-1.5 ${tone.title}`}>
          <span>{describeCode(code)}</span>
          {isNew && (
            <span className="px-1.5 py-px rounded text-[10px] font-bold bg-slate-900/80 text-white dark:bg-white/90 dark:text-slate-900">
              NEW
            </span>
          )}
        </div>
        <div data-testid={testId} className="font-mono text-sm text-slate-700 dark:text-slate-200 break-words">
          {code.manualCode}
        </div>
        {warning && (
          <div className="mt-1 flex items-start gap-1 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
            <span>{warning}</span>
          </div>
        )}
      </div>
      {action}
    </div>
  );
}
