import { describe, expect, it } from 'vitest';
import { buildLabelCardSvg } from '../src/lib/labelCard.js';

const text = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

describe('label card', () => {
  it('Matter: the QR, the manual code under it, then the device name', async () => {
    const { svg } = await buildLabelCardSvg({
      title: 'Eve Energy',
      subtitle: 'Office',
      protocol: 'matter',
      qrPayload: 'MT:Y.K9042C00KA0648G00',
      manualCode: '3497-011-2332',
    });
    expect(svg).toContain('<svg x=');
    expect(text(svg)).toEqual(['3497-011-2332', 'Eve Energy', 'Office']);
    expect(svg).not.toContain('MATTER');
  });

  it('HomeKit: the digits in two rows of four, then the QR', async () => {
    const { svg } = await buildLabelCardSvg({
      title: 'Garage',
      protocol: 'homekit',
      qrPayload: 'X-HM://0071UGQVXEV12',
      manualCode: '482-91-357',
    });
    expect(text(svg).slice(0, 2)).toEqual(['4829', '1357']);
    expect(svg).not.toContain('M2.5 11 12 3l9.5 8'); // no house mark
    expect(svg.indexOf('4829')).toBeLessThan(svg.indexOf('<svg x='));
  });

  it('Z-Wave: the QR, then the S2 PIN and the DSK in two lines', async () => {
    const dsk = '18234-50219-33781-04456-29903-61127-08845-52390';
    const { svg } = await buildLabelCardSvg({ title: 'Door', protocol: 'zwave', manualCode: dsk, pin: '18234' });
    expect(text(svg).slice(0, 4)).toEqual(['S2 PIN', '18234', '18234-50219-33781-04456', '29903-61127-08845-52390']);
  });

  it('escapes names, and grows to fit with no QR', async () => {
    const withQr = await buildLabelCardSvg({
      title: 'A',
      manualCode: '3497-011-2332',
      qrPayload: 'MT:Y.K9042C00KA0648G00',
    });
    const without = await buildLabelCardSvg({ title: 'Tom & Jerry <lamp>', manualCode: '3497-011-2332' });
    expect(without.svg).toContain('Tom &amp; Jerry &lt;lamp&gt;');
    expect(without.height).toBeLessThan(withQr.height);
  });
});
