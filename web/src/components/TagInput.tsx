import { X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

export interface TagSuggestion {
  name: string;
  /** Devices with this tag, shown beside it and used to rank the most-used. */
  count: number;
}

interface TagInputProps {
  /** Ties a visible <label htmlFor> to the field. */
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
  /** The vault's tags. */
  suggestions: TagSuggestion[];
  placeholder?: string;
}

type Option = { kind: 'tag'; name: string; count: number } | { kind: 'new'; name: string };

/** How many suggestions are listed at once. */
const MAX_SHOWN = 8;

/**
 * Tags as chips, with the vault's existing tags suggested while typing, so "Thread" is reused
 * instead of a new "Thred" appearing. A name the vault doesn't have can still be added, as a
 * clearly new tag. Names match whatever their case: typing "thread" adds the existing "Thread".
 *
 * Enter adds what's typed (or the suggestion moved to with the arrow keys); with nothing typed
 * it's left to the form. Comma adds too, and pasting "a, b" adds both. Leaving the field adds
 * what's typed, so it isn't lost on Save.
 */
export function TagInput({ id, value, onChange, suggestions, placeholder }: TagInputProps) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  // -1: no suggestion chosen with the arrow keys yet.
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const chosen = new Set(value.map((v) => v.toLowerCase()));
  const query = text.trim().toLowerCase();
  const available = suggestions.filter((s) => !chosen.has(s.name.toLowerCase()));
  const matches = query
    ? available
        .filter((s) => s.name.toLowerCase().includes(query))
        .sort(
          (a, b) =>
            Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query)) ||
            b.count - a.count ||
            a.name.localeCompare(b.name)
        )
    : [...available].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const known = query && (chosen.has(query) || suggestions.some((s) => s.name.toLowerCase() === query));
  const options: Option[] = [
    ...matches.slice(0, MAX_SHOWN).map((s) => ({ kind: 'tag' as const, name: s.name, count: s.count })),
    ...(query && !known ? [{ kind: 'new' as const, name: text.trim() }] : []),
  ];

  /** Adds tags by name, using the vault's spelling when it has one. Returns what's left untyped. */
  const add = (names: string[]) => {
    const next = [...value];
    const seen = new Set(chosen);
    for (const raw of names) {
      const name = raw.trim();
      if (!name) continue;
      const canonical = suggestions.find((s) => s.name.toLowerCase() === name.toLowerCase())?.name ?? name;
      if (seen.has(canonical.toLowerCase())) continue;
      seen.add(canonical.toLowerCase());
      next.push(canonical);
    }
    if (next.length !== value.length) onChange(next);
    setText('');
    setActive(-1);
  };

  const remove = (name: string) => onChange(value.filter((v) => v !== name));

  const showList = open && options.length > 0;
  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div className="space-y-1">
      {/* A click anywhere in the box puts the cursor in the field (a mouse convenience; the
          keyboard reaches the field directly), so the box itself is only presentation. */}
      <div
        role="presentation"
        className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 focus-within:ring-2 focus-within:ring-brand-500/40 cursor-text"
        onClick={() => inputRef.current?.focus()}>
        {value.map((name) => (
          <span
            key={name}
            className="inline-flex items-center gap-1 pl-2 pr-0.5 py-0.5 rounded-md bg-white dark:bg-night-850 border border-slate-200 dark:border-night-700 text-xs">
            {name}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remove(name);
              }}
              aria-label={`Remove ${name}`}
              className="p-0.5 rounded text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
          value={text}
          placeholder={value.length ? '' : placeholder}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onBlur={() => {
            add([text]);
            setOpen(false);
          }}
          onChange={(e) => {
            const typed = e.target.value;
            setOpen(true);
            setActive(-1);
            // A comma ends a tag; pasting "a, b, c" adds a and b and leaves c being typed.
            if (typed.includes(',')) {
              const parts = typed.split(',');
              const rest = parts.pop() ?? '';
              add(parts);
              setText(rest.trimStart());
            } else {
              setText(typed);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(i + 1, options.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, -1));
            } else if (e.key === 'Enter') {
              const picked = showList && active >= 0 ? options[active] : undefined;
              if (picked || query) {
                // Adding a tag, not submitting the form.
                e.preventDefault();
                add([picked ? picked.name : text]);
              }
            } else if (e.key === 'Escape' && showList) {
              // Closes the suggestions only, not the dialog around the field.
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else if (e.key === 'Backspace' && !text && value.length) {
              remove(value[value.length - 1]!);
            }
          }}
          className="flex-1 min-w-32 bg-transparent py-1 text-xs focus:outline-none"
        />
      </div>

      {showList && (
        // In the flow rather than floating, so a dialog that scrolls can't cut it off.
        <ul
          id={listId}
          role="listbox"
          aria-label={query ? 'Matching tags' : 'Most used tags'}
          className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-night-600 bg-white dark:bg-night-750 shadow-lg py-1 text-xs">
          {!query && (
            <li role="presentation" className="px-3 pt-1 pb-0.5 text-[11px] text-slate-400">
              Most used
            </li>
          )}
          {options.map((o, i) => (
            <li
              key={`${o.kind}:${o.name}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              // Before the field's blur, so picking a tag doesn't first add the typed text.
              onMouseDown={(e) => {
                e.preventDefault();
                add([o.name]);
              }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-1.5 flex items-center justify-between gap-3 cursor-pointer ${
                i === active ? 'bg-brand-500/10 text-brand-700 dark:text-brand-300' : ''
              }`}>
              {o.kind === 'tag' ? (
                <>
                  <span className="truncate">{o.name}</span>
                  <span className="text-slate-400 tabular-nums">{o.count}</span>
                </>
              ) : (
                <span>
                  Add <strong>“{o.name}”</strong> as a new tag
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
