import { describe, expect, it } from 'vitest';
import { touchingAt, wholeWordsAt } from '../../scripts/drive/page-probes';

const whole = (text: string, needle: string): boolean => wholeWordsAt(text, text.indexOf(needle), needle);

describe('where whole words end', () => {
  it('keeps the word rule for text without a digit: a letter, digit or underscore touching an end that is one breaks it', () => {
    expect(whole('Reopens guided setup', 'guide')).toBe(false);
    expect(whole('Joint Checkingupdated Dec 11', 'Joint Checking')).toBe(false);
    expect(whole('Reopens guided setup', 'guided setup')).toBe(true);
    expect(whole('Pay (FSA)', '(FSA)')).toBe(true);
    expect(whole('Sub-Account', 'Account')).toBe(true);
    expect(wholeWordsAt('saved', 0, 'Saved')).toBe(false);
  });

  it('refuses an amount that runs on into a digit, or into a point or comma and a digit', () => {
    expect(whole('$277,500.00', '$277')).toBe(false);
    expect(whole('$277,500.00', '$277,500')).toBe(false);
    expect(whole('$1,250,000', '$1,250')).toBe(false);
    expect(whole('$1,250.75', '$1,250')).toBe(false);
    expect(whole('Total $1,250.', '$1,250')).toBe(true);
    expect(whole('$1,250, then more', '$1,250')).toBe(true);
    expect(whole('$277,500.00', '$277,500.00')).toBe(true);
  });

  it('refuses an amount that starts straight after a digit, or after a digit and a point or comma', () => {
    expect(whole('$277,500.00', '500.00')).toBe(false);
    expect(whole('Up 2.5% this year', '5%')).toBe(false);
    expect(whole('Up 2.5% this year', '2.5%')).toBe(true);
  });

  it('refuses an amount that follows a minus or plus sign, directly or with a currency mark between, and lets a left-out currency mark through', () => {
    expect(whole('−$5,732 vs last month', '$5,732')).toBe(false);
    expect(whole('−$5,732 vs last month', '5,732')).toBe(false);
    expect(whole('−$5,732 vs last month', '−$5,732')).toBe(true);
    expect(whole('-$114.00', '$114.00')).toBe(false);
    expect(whole('+$23,190 (+1.9%)', '$23')).toBe(false);
    expect(whole('+$23,190 (+1.9%)', '$23,190')).toBe(false);
    expect(whole('+$23,190 (+1.9%)', '+$23,190')).toBe(true);
    expect(whole('+$23,190 (+1.9%)', '1.9%')).toBe(false);
    expect(whole('+$23,190 (+1.9%)', '+1.9%')).toBe(true);
    expect(whole('Balance $1,250', '1,250')).toBe(true);
    expect(whole('Balance $1,250', '$1,250')).toBe(true);
  });

  it('does not take a hyphen before a word as a sign, so words that start with a letter keep the word rule', () => {
    expect(whole('Sub-Account 1 of 3', 'Account 1')).toBe(true);
    expect(whole('Plan 401k-Roth 2', 'Roth 2')).toBe(true);
  });

  it('reads a - straight after a letter, a digit or a closing bracket as a hyphen, so the number after it stands whole', () => {
    expect(whole('Plan for 10-20 years', '20 years')).toBe(true);
    expect(whole('Balance on 2026-11-30', '11-30')).toBe(true);
    expect(whole('Balance on 2026-11-30', '30')).toBe(true);
    expect(whole('Open a solo-401(k) first', '401(k)')).toBe(true);
    expect(whole('The 1871-to-2022 replay', '2022')).toBe(true);
    expect(whole('iShares 7-10 Year Treasury Bond ETF', '10 Year Treasury Bond ETF')).toBe(true);
    expect(whole('the 2025-26 academic year', '26 academic year')).toBe(true);
    expect(whole('Range $1.2M-$1.8M', '$1.8M')).toBe(true);
    expect(whole('Range $1.2M-$1.8M', '1.8M')).toBe(true);
    expect(whole('Plan (A)-2 and [B]-3 and {C}-4', '2')).toBe(true);
    expect(whole('Plan (A)-2 and [B]-3 and {C}-4', '3')).toBe(true);
    expect(whole('Plan (A)-2 and [B]-3 and {C}-4', '4')).toBe(true);
  });

  it('keeps a - with no letter, digit or closing bracket before it as a minus sign, and U+2212 and + as signs everywhere', () => {
    expect(whole('Day loss -$20', '$20')).toBe(false);
    expect(whole('Day loss -$20', '20')).toBe(false);
    expect(whole('Change (-10%)', '10%')).toBe(false);
    expect(whole('-20 at the start', '20')).toBe(false);
    expect(whole('Net −$5,732', '$5,732')).toBe(false);
    expect(whole('Net−$5,732', '$5,732')).toBe(false);
    expect(whole('Net+$5,732', '$5,732')).toBe(false);
    expect(whole('Day loss -$20', '-$20')).toBe(true);
  });

  it('reads a - straight after any other mark as a minus sign, even where it joins two numbers, as Limits says', () => {
    expect(whole('Fees of 5%-10% a year', '10%')).toBe(false);
    expect(whole('From 10°-20° today', '20°')).toBe(false);
    expect(whole('Fees of 5%-10% a year', '5%-10%')).toBe(true);
    expect(touchingAt('Fees of 5%-10% a year', 'Fees of 5%-10% a year'.indexOf('10%'), 3)).toBe('-10%');
  });
});

describe('what the page shows at a place that is not whole words', () => {
  it('takes in the characters that touch the words on either side', () => {
    const at = (text: string, needle: string) => touchingAt(text, text.indexOf(needle), needle.length);
    expect(at('Balance $277,500.00 today', '$277')).toBe('$277,500.00');
    expect(at('−$5,732 vs last month', '$5,732')).toBe('−$5,732');
    expect(at('−$5,732 vs last month', '5,732')).toBe('−$5,732');
    expect(at('+$23,190 (+1.9%)', '$23')).toBe('+$23,190');
    expect(at('Up 2.5% this year', '5%')).toBe('2.5%');
    expect(at('Total $1,250. Paid', '$1,250')).toBe('$1,250');
    expect(at('$277,500.00', '500.00')).toBe('$277,500.00');
  });

  it('takes in the letters that touch a word, and nothing that does not touch it by the word rule', () => {
    const at = (text: string, needle: string) => touchingAt(text, text.indexOf(needle), needle.length);
    expect(at('Reopens guided setup', 'guide')).toBe('guided');
    expect(at('Joint Checkingupdated Dec 11, 2026', 'Joint Checking')).toBe('Joint Checkingupdated');
    expect(at('Sub-Account 1 of 3', 'Account 1')).toBe('Account 1');
    expect(at('Pay $Apple, 2.5', 'pple')).toBe('Apple');
  });

  it('takes in a minus sign before an amount, and not a hyphen that joins a word or number to it', () => {
    const at = (text: string, needle: string) => touchingAt(text, text.indexOf(needle), needle.length);
    expect(at('Day loss -$20', '$20')).toBe('-$20');
    expect(at('Change (-10%)', '10%')).toBe('-10%');
    expect(at('Net −$5,732', '5,732')).toBe('−$5,732');
    expect(at('Plan for 10-20 years', '2')).toBe('20');
    expect(at('iShares 7-10 Year Treasury Bond ETF', '10 Yea')).toBe('10 Year');
    expect(at('Range $1.2M-$1.8M', '1.8')).toBe('1.8M');
  });
});
