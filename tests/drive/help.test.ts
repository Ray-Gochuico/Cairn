import { describe, expect, it } from 'vitest';
import { usageText } from '../../scripts/drive/help';

const flat = (text: string): string => text.replace(/\s+/g, ' ');

function part(title: string): string {
  const text = usageText();
  const start = text.indexOf(`\n${title}:\n`);
  expect(start, `the help has a ${title} part`).toBeGreaterThanOrEqual(0);
  const end = text.indexOf('\n\n', start + 1);
  return flat(text.slice(start, end < 0 ? undefined : end));
}

describe('the help says no more than the driver checks', () => {
  it('says how scrolling, ellipses, field values and accessible names are judged', () => {
    const seeing = part('What a person can see');
    expect(seeing).toContain('the driver brings it to the middle of its scrolling box when it is out of the window or looks covered, so a sticky bar the text scrolls under is not a cover; every box it scrolled is scrolled back afterwards');
    expect(seeing).toContain('part of them cut off (by an ellipsis too) or covered');
    expect(seeing).toContain("A text field's value counts as shown when its field is; expect-whole-values checks that the field shows all of it.");
    expect(seeing).toContain('an accessible name passes once its element is on show at one of the points where covers are checked');
  });

  it('states each limit of what is sampled or out of reach in one sentence', () => {
    const limits = part('Limits');
    for (const sentence of [
      "A line of text counts as cut off when 1 px or more of a character's width, or more than a fifth of its height at the top or at the bottom, is clipped.",
      'What covers text is checked at three points of each line, at half its height: both ends, a little inside, and the middle. A box that covers none of them is missed: a small one between them, or one over only the upper or lower part of the line.',
      'A list that draws only the rows near the window, such as All transactions, holds no other rows in the page: a row scrolled out of it fails expect-text and passes expect-no-text.',
      "Words in a box that scrolls are checked only when the driver can bring them whole into view: text placed directly in a scrolling box, or a line wider than that box, fails with 'could not be brought into the window'.",
      "A signal that comes before the driver has loaded (on this machine, its first quarter second) ends it as it ends any program: nothing is printed or recorded, and the exit code is the signal's own.",
    ]) {
      expect(limits).toContain(sentence);
    }
    expect(limits).not.toContain('so a small box over a stretch between those points is missed');
  });
});
