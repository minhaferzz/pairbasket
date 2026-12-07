import { House, Search, SquareTerminal, Waves } from 'lucide-react';
import type { ReactNode } from 'react';

export type IntegrationGroup = 'hubs' | 'tools';

/** The sections Settings › Integrations splits into, in order. */
export const INTEGRATION_GROUPS = [
  { key: 'hubs', title: 'Smart-home hubs' },
  { key: 'tools', title: 'Tools' },
] as const satisfies readonly { key: IntegrationGroup; title: string }[];

/** Every integration, in the order Settings › Integrations lists them. */
export const INTEGRATIONS = [
  {
    key: 'home-assistant',
    group: 'hubs',
    label: 'Home Assistant',
    icon: <House className="w-5 h-5" />,
    summary: 'Match devices, import Z-Wave codes, and open codes from a dashboard.',
    intro:
      'Connect to Home Assistant to match devices, import Z-Wave SmartStart codes, and open a device’s codes from a dashboard.',
  },
  {
    key: 'zwave-js-ui',
    group: 'hubs',
    label: 'Z-Wave JS UI (standalone)',
    icon: <Waves className="w-5 h-5" />,
    summary: 'Import Z-Wave SmartStart codes live or from an exported file.',
    intro: 'Import Z-Wave SmartStart codes live from Z-Wave JS UI, or from an exported file.',
  },
  {
    key: 'matter-lookup',
    group: 'tools',
    label: 'Matter device lookup',
    icon: <Search className="w-5 h-5" />,
    summary: 'Names Matter devices from the CSA’s public device list.',
    intro: 'Fills in the maker and model of a new Matter device from its vendor and product ids.',
  },
  {
    key: 'scripts',
    group: 'tools',
    label: 'Your own scripts',
    icon: <SquareTerminal className="w-5 h-5" />,
    summary: 'Send codes to PairBasket from any other tool.',
    intro: 'Add devices from a script of your own, one at a time or a whole list, with a preview first.',
  },
] as const satisfies readonly {
  key: string;
  group: IntegrationGroup;
  label: string;
  icon: ReactNode;
  summary: string;
  intro: string;
}[];

export type IntegrationKey = (typeof INTEGRATIONS)[number]['key'];

/** The integration a page address names, or undefined for one that isn't. */
export const findIntegration = (key: string | null) => INTEGRATIONS.find((i) => i.key === key);
