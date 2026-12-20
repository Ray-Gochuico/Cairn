import { describe, it, expect } from 'vitest';
import { detectIssuer } from '@/pdf/detect-issuer';
import { Issuer } from '@/types/enums';
import type { PdfTextItem } from '@/pdf/types';

const page1 = (str: string): PdfTextItem[] => [
  { page: 1, str, x: 0, y: 0, width: 10, height: 8 },
];

describe('detectIssuer', () => {
  it.each([
    ['JPMorgan Chase Bank, N.A.', Issuer.CHASE],
    ['Manage your account at americanexpress.com', Issuer.AMEX],
    ['Citibank, N.A. cardmember', Issuer.CITI],
    ['Discover card statement', Issuer.DISCOVER],
    ['Capital One Bank (USA), N.A.', Issuer.CAPITAL_ONE],
    ['Bank of America credit card', Issuer.BOA],
    ['Wells Fargo & Company', Issuer.WELLS_FARGO],
  ])('detects %s', (text, expected) => {
    expect(detectIssuer(page1(text))).toBe(expected);
  });

  it('returns UNKNOWN when no signature matches', () => {
    expect(detectIssuer(page1('Generic Local Credit Union'))).toBe(Issuer.UNKNOWN);
  });

  it('only scans page 1', () => {
    const items: PdfTextItem[] = [
      { page: 1, str: 'no issuer here', x: 0, y: 0, width: 10, height: 8 },
      { page: 2, str: 'JPMorgan Chase', x: 0, y: 0, width: 10, height: 8 },
    ];
    expect(detectIssuer(items)).toBe(Issuer.UNKNOWN);
  });

  const at = (y: number, ...cells: [x: number, str: string][]): PdfTextItem[] =>
    cells.map(([x, str]) => ({ page: 1, str, x, y, width: 4 * str.length, height: 8 }));

  it('is not misled by a payment to another bank', () => {
    const row = at(300, [50, '10/14/25'], [110, 'ONLINE PAYMENT TO CHASE CARD'], [500, '$250.00']);
    expect(detectIssuer([...at(20, [50, 'Wells Fargo Active Cash Visa Card']), ...row])).toBe(Issuer.WELLS_FARGO);
    expect(detectIssuer([...at(20, [50, 'Lakeshore Credit Union']), ...row])).toBe(Issuer.UNKNOWN);
  });

  it('a legal name or a web address outweighs a word', () => {
    expect(detectIssuer(at(20, [50, 'Discover more with your card from Capital One']))).toBe(Issuer.CAPITAL_ONE);
    expect(detectIssuer([...at(20, [50, 'Chase a better rate']), ...at(40, [50, 'Customer service: wellsfargo.com'])])).toBe(Issuer.WELLS_FARGO);
  });

  it('a bare word counts at the top of the page only', () => {
    expect(detectIssuer(at(20, [50, 'Chase Freedom']))).toBe(Issuer.CHASE);
    expect(detectIssuer(at(700, [50, 'Move a balance from Chase or Citi']))).toBe(Issuer.UNKNOWN);
  });
});
