import { describe, expect, it } from 'vitest';
import { collapseChoices, readableParts, snapshotLinesWith } from '../../scripts/drive/snapshot-text';

const PDF_ROW = [
  '- row "Include HARBORVIEW GROCER":',
  '  - cell "Include HARBORVIEW GROCER":',
  '    - checkbox "Include HARBORVIEW GROCER" [checked]',
  '  - cell:',
  '    - combobox "Category for HARBORVIEW GROCER":',
  '      - option "— uncategorized —" [selected]',
  '      - option "Home"',
  '      - option "Home Maintenance"',
  '  - cell "45.67"',
].join('\n');

describe('collapseChoices', () => {
  it('shows a choice box as its chosen option and how many options it has', () => {
    expect(collapseChoices(PDF_ROW).split('\n')).toEqual([
      '- row "Include HARBORVIEW GROCER":',
      '  - cell "Include HARBORVIEW GROCER":',
      '    - checkbox "Include HARBORVIEW GROCER" [checked]',
      '  - cell:',
      '    - combobox "Category for HARBORVIEW GROCER": "— uncategorized —" (3 options)',
      '  - cell "45.67"',
    ]);
  });

  it('says when nothing is chosen, and leaves a choice box with other children alone', () => {
    expect(collapseChoices('- listbox "Pick":\n  - option "A"\n  - option "B"')).toBe('- listbox "Pick": nothing chosen (2 options)');
    const mixed = '- combobox "Search":\n  - textbox "Search"\n  - option "A"';
    expect(collapseChoices(mixed)).toBe(mixed);
    expect(collapseChoices('- combobox "Type": HSA')).toBe('- combobox "Type": HSA');
  });
});

describe('readableParts', () => {
  it('reads the name and the text of a snapshot line, and not its role or state', () => {
    expect(readableParts('  - button "Confirm Taxable Brokerage": Confirm')).toEqual(['Confirm Taxable Brokerage', 'Confirm']);
    expect(readableParts('- heading "Monthly check-in" [level=1]')).toEqual(['Monthly check-in']);
    expect(readableParts('- text: "Health Savings What was the balance on Nov 30, 2026?(Last entered: $5,300.00)"')).toEqual([
      'Health Savings What was the balance on Nov 30, 2026?(Last entered: $5,300.00)',
    ]);
    expect(readableParts('- paragraph: November 2026 close')).toEqual(['November 2026 close']);
    expect(readableParts('- status')).toEqual([]);
    expect(readableParts('    - /url: /spending')).toEqual([]);
    expect(readableParts(`- 'heading "Rates: 4.5%" [level=2]'`)).toEqual(['Rates: 4.5%']);
  });
});

describe('snapshotLinesWith', () => {
  const snapshot = [
    '- main:',
    '  - text: "Health Savings What was the balance on Nov 30, 2026?(Last entered: $5,300.00)"',
    '  - button "Save Health Savings balance": Save',
    '  - heading "Monthly check-in" [level=1]',
  ].join('\n');

  it('finds text that crosses elements on one printed line, in any case', () => {
    expect(snapshotLinesWith(snapshot, 'health savings what was the balance')).toHaveLength(1);
    expect(snapshotLinesWith(snapshot, 'Save Health Savings balance')).toHaveLength(1);
  });

  it('does not match role words, states or text split across two lines', () => {
    expect(snapshotLinesWith(snapshot, 'button')).toEqual([]);
    expect(snapshotLinesWith(snapshot, 'level=1')).toEqual([]);
    expect(snapshotLinesWith(snapshot, 'Save Monthly')).toEqual([]);
    expect(snapshotLinesWith(snapshot, '   ')).toEqual([]);
  });

  it('does not match an option a closed choice box only offers', () => {
    expect(snapshotLinesWith(collapseChoices(PDF_ROW), 'Home Maintenance')).toEqual([]);
    expect(snapshotLinesWith(collapseChoices(PDF_ROW), 'uncategorized')).toHaveLength(1);
  });
});
