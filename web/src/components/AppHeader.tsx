import { GalleryHorizontalEnd, Plus, Printer, Search, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { BrandMark } from './BrandMark.js';
import { Button } from './Button.js';

/**
 * The bar across the top: the name and version, the search (on wider screens; phones have
 * theirs above the devices), Flip through, Print sheet, Settings and Add.
 */
export function AppHeader({
  subtitle,
  search,
  onSearch,
  canFlip,
  onFlip,
  printing,
  onPrint,
  inSettings,
  onSettings,
  notifications,
  onAdd,
}: {
  /** "v1.0.0 · 21 devices". */
  subtitle: string;
  search: string;
  onSearch: (value: string) => void;
  canFlip: boolean;
  onFlip: () => void;
  /** The print sheet is on show: the button goes back to the devices. */
  printing: boolean;
  onPrint: () => void;
  inSettings: boolean;
  onSettings: () => void;
  notifications?: ReactNode;
  onAdd: () => void;
}) {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-white shadow-xs bg-brand-600">
            <BrandMark className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-sm leading-tight tracking-tight truncate">PairBasket</div>
            <div className="text-xs text-muted leading-tight truncate">{subtitle}</div>
          </div>
        </div>

        <div className="hidden md:flex flex-1 max-w-md">
          <SearchField value={search} onChange={onSearch} placeholder="Search devices, areas, manual codes, notes..." />
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <Button
            onClick={onFlip}
            disabled={!canFlip}
            title="Walk through the codes on screen one at a time, to pair them in a row"
            variant="secondary">
            <GalleryHorizontalEnd className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Flip through</span>
          </Button>

          <Button onClick={onPrint} title="Printable reference sheet" variant="secondary">
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{printing ? 'Devices' : 'Print sheet'}</span>
          </Button>

          {notifications}

          <button
            type="button"
            onClick={onSettings}
            aria-pressed={inSettings}
            className={`p-2 rounded-lg border hover:opacity-90 cursor-pointer ${
              inSettings
                ? 'bg-brand-500/15 border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-line-strong bg-raised hover:bg-raised-hover'
            }`}
            title="Settings: areas, backups, Trash, the mobile app, appearance"
            aria-label="Settings">
            <Settings className="w-4 h-4" />
          </button>

          <Button onClick={onAdd} variant="primary" className="shadow-xs">
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </Button>
        </div>
      </div>
    </header>
  );
}

/** The device search: one in the header on wider screens, one above the devices on a phone. */
export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative w-full">
      <Search
        aria-hidden="true"
        className="pointer-events-none w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="Search devices"
        className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-line bg-field field-focus"
      />
    </div>
  );
}
