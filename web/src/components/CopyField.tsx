import { CopyButton } from './CopyButton.js';

/** A value to type elsewhere (an address, a code, a key), with a button that copies it. */
export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-field border border-line">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-muted">{label}</div>
        <code className="block font-mono text-[11px] break-all select-all text-control">{value}</code>
      </div>
      <CopyButton label={label} value={value} />
    </div>
  );
}
