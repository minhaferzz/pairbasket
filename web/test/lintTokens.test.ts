import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// The lint rule in eslint.config.js that keeps light/dark colour pairs out of the web app.
const root = path.resolve(import.meta.dirname, '../..');
const lint = async (code: string) => {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: path.join(root, 'web/src/probe.tsx') });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message);
};

describe('the colour-token lint rule', () => {
  it('flags the dark half of a pair that has a token, naming the token', async () => {
    const messages = await lint(
      [
        `export const a = <div className="border border-slate-200 dark:border-night-700" />;`,
        "export const b = <div className={`p-2 ${'x'} bg-white dark:bg-night-850`} />;",
        `export const c = ['text-slate-500 dark:text-slate-400', 'dark:hover:border-night-600'];`,
        `export const d = 'bg-white/50 dark:bg-night-850/50';`,
      ].join('\n')
    );
    expect(messages).toHaveLength(5);
    expect(messages[0]).toMatch(/border-line/);
    expect(messages[1]).toMatch(/bg-surface/);
    expect(messages[2]).toMatch(/text-muted/);
    expect(messages[3]).toMatch(/border-line-strong/);
  });

  it('leaves tokens, always-dark colours and dark colours without a token alone', async () => {
    const messages = await lint(
      [
        `export const a = <div className="border-line bg-surface/50 text-muted hover:border-line-strong" />;`,
        `export const b = <div className="bg-night-750 border-night-600 text-slate-400" />;`,
        `export const c = <div className="dark:bg-night-900 dark:text-slate-100 dark:border-night-500" />;`,
      ].join('\n')
    );
    expect(messages).toEqual([]);
  });
});
