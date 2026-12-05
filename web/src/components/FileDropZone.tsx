import { Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../lib/cx.js';

interface FileDropZoneProps {
  /** What it takes, for the file picker: "image/*", "application/json,.json". */
  accept: string;
  /** Says what the file is: "Take or choose a photo of the sticker". */
  title: ReactNode;
  /** A line under the title: where to find the file, or what happens to it. */
  hint?: ReactNode;
  /** The file input's name for screen readers, when the title alone isn't enough. */
  inputLabel?: string;
  onFile: (file: File) => void;
}

/**
 * A large dashed box to drop a file on, or click to choose one: a sticker photo, an export to
 * import. It brightens while a file is dragged over it. Only the first file dropped is taken.
 */
export function FileDropZone({ accept, title, hint, inputLabel, onFile }: FileDropZoneProps) {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      // Leaving for one of the box's own children isn't leaving the box.
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onFile(file);
      }}
      className={cx(
        'block rounded-xl border-2 border-dashed bg-field p-8 text-center space-y-2 cursor-pointer hover:border-brand-500 focus-ring-within',
        over ? 'border-brand-500 bg-brand-500/5' : 'border-line-strong'
      )}>
      <Upload className={cx('w-7 h-7 mx-auto', over ? 'text-brand-500' : 'text-slate-400')} />
      <div className="text-xs font-semibold">{title}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
      <input
        type="file"
        accept={accept}
        className="sr-only"
        aria-label={inputLabel}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </label>
  );
}
