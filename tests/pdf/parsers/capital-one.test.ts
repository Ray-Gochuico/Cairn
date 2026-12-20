import { describe, it, expect } from 'vitest';
import { parseCapitalOne } from '@/pdf/parsers/capital-one';
import type { PdfTextItem } from '@/pdf/types';
import fixture from '../../fixtures/pdf/capital-one-sample.json';

describe('parseCapitalOne', () => {
  it('parses the Capital One activity table', () => {
    expect(parseCapitalOne(fixture as PdfTextItem[])).toEqual([
      { date: '2026-03-02', merchantRaw: 'WALMART.COM', merchant: 'WALMART.COM', amount: 48.77 },
      { date: '2026-03-08', merchantRaw: 'SHELL OIL 12345678', merchant: 'SHELL OIL', amount: 52.1 },
    ]);
  });

  it('reads dates printed with the name of the month', () => {
    const item = (str: string, x: number, y: number): PdfTextItem => ({ page: 1, str, x, y, width: 4 * str.length, height: 8 });
    const items = [
      item('Dec 5, 2025 - Jan 4, 2026', 50, 40),
      item('Dec 18', 50, 100), item('Dec 20', 100, 100), item('HOTEL MARISOL', 150, 100), item('$1,412.80', 500, 100),
      item('Jan 2', 50, 112), item('Jan 3', 100, 112), item('NORTHWIND ELECTRIC', 150, 112), item('- $74.19', 500, 112),
    ];
    expect(parseCapitalOne(items)).toEqual([
      { date: '2025-12-18', merchantRaw: 'Dec 20 HOTEL MARISOL', merchant: 'HOTEL MARISOL', amount: 1412.8 },
      { date: '2026-01-02', merchantRaw: 'Jan 3 NORTHWIND ELECTRIC', merchant: 'NORTHWIND ELECTRIC', amount: -74.19 },
    ]);
  });
});
