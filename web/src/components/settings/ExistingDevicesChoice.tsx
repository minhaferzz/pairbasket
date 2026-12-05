import type { ReactNode } from 'react';

export type ImportStrategy = 'skip' | 'overwrite';

interface ExistingDevicesChoiceProps {
  /** Ties the radios together; one per page. */
  name: string;
  value: ImportStrategy;
  onChange: (value: ImportStrategy) => void;
  /** What overwrite does here: "Replace with the backup’s version". */
  overwriteLabel: string;
  /** A line under the choices, shown while overwrite is picked. */
  overwriteHint?: ReactNode;
}

/** An import's choice for devices already saved: keep them, or take the file's version. */
export function ExistingDevicesChoice({
  name,
  value,
  onChange,
  overwriteLabel,
  overwriteHint,
}: ExistingDevicesChoiceProps) {
  const options: [ImportStrategy, string][] = [
    ['skip', 'Keep what you have'],
    ['overwrite', overwriteLabel],
  ];
  return (
    <fieldset className="space-y-1.5">
      <legend className="font-medium mb-1">For devices you already have</legend>
      {options.map(([option, label]) => (
        <label key={option} className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            name={name}
            checked={value === option}
            onChange={() => onChange(option)}
            className="accent-brand-600"
          />
          <span>{label}</span>
        </label>
      ))}
      {value === 'overwrite' && overwriteHint && <p className="text-muted">{overwriteHint}</p>}
    </fieldset>
  );
}
