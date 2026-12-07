import { House, Search, SquareTerminal, Waves } from 'lucide-react';
import type { ReactNode } from 'react';

/** Every integration, in the order Settings › Integrations lists them. */
export const INTEGRATIONS = [
  {
    key: 'zwave-js-ui',
    label: 'Z-Wave JS UI (standalone)',
    icon: <Waves className="w-5 h-5" />,
    summary: 'Running it on its own? Connect to read its SmartStart list live, or import its export.',
    intro:
      'For Z-Wave JS UI running on its own, without Home Assistant: connect to it, or import its exported file, to bring in the Z-Wave devices on its SmartStart list, so you don’t have to scan each one again.',
  },
  {
    key: 'matter-lookup',
    label: 'Matter device lookup',
    icon: <Search className="w-5 h-5" />,
    summary: 'Names Matter devices from the CSA’s public device list.',
    intro: 'Fills in the maker and model of a new Matter device from its vendor and product ids.',
  },
  {
    key: 'home-assistant',
    label: 'Home Assistant',
    icon: <House className="w-5 h-5" />,
    summary: 'Match devices, import Z-Wave codes, and open codes from a dashboard.',
    intro:
      'Connect to Home Assistant to match devices, import Z-Wave SmartStart codes, and open a device’s codes from a dashboard.',
  },
  {
    key: 'scripts',
    label: 'Your own scripts',
    icon: <SquareTerminal className="w-5 h-5" />,
    summary: 'Send codes to PairBasket from any other tool.',
    intro: 'Add devices from a script of your own, one at a time or a whole list, with a preview first.',
  },
] as const satisfies readonly { key: string; label: string; icon: ReactNode; summary: string; intro: string }[];

export type IntegrationKey = (typeof INTEGRATIONS)[number]['key'];

/** The integration a page address names, or undefined for one that isn't. */
export const findIntegration = (key: string | null) => INTEGRATIONS.find((i) => i.key === key);
