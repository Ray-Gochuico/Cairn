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
    expect(seeing).toContain('when it is out of the window, the driver brings it to the middle of its scrolling box at once, waits until the page has drawn again (two animation frames at least, so a popover placed by script has followed its word), and judges it where a person sees it then');
    expect(seeing).toContain('brought to the middle only when what covers it sticks, or sits in a box that sticks (position sticky), so a sticky bar the text scrolls under is not a cover; a popover, dialog, menu, list, tooltip or anything else drawn over the text is a cover, and the driver does not scroll away from it');
    expect(seeing).toContain('After each text step every box the driver scrolled is scrolled back at once, and the page is given the same time to draw again.');
    expect(seeing).toContain('the first character of a line is never taken as replaced by the ellipsis, only clipped by its box');
    expect(seeing).toContain('unless the same words are drawn, only partly on show, by that element, by something inside it or by something it sits in: then the drawn words are reported as only partly on show');
    expect(seeing).toContain("They match the page's own letters, not the capitals CSS may draw them in");
    expect(seeing).toContain('part of them cut off (by an ellipsis too) or covered');
    expect(seeing).toContain("A text field's value counts as shown when its field is; expect-whole-values checks that the field shows all of it.");
    expect(seeing).toContain('an accessible name passes once its element is on show at one of the points where covers are checked');
  });

  it('says what the failure picture of a text step shows, and that a region is outlined when it has no words to show', () => {
    const evidence = part('Evidence');
    expect(evidence).toContain(
      'failure-step-NN.png and .txt when a step fails. The shot outlines what failed in red when the driver can point at it. For expect-text, expect-no-text and wait-text that is the box holding the words the message is about, in or out of a region, when the driver finds that box again and it takes up space; when it does not, nothing is outlined. The page is brought to that box for the shot when the step brought those words to the middle of their scrolling box to judge them, or when that box is not whole in the window and inside every box around it that clips what it holds, and otherwise the shot is taken where the page is; after the shot the page is scrolled back as the step found it, and the line naming the shot says whether the page was scrolled for it. When one of those three steps names a region the driver found and has no such words to show, the region is outlined instead, as the control or region is that any other step points at; Limits says how such a shot is taken. Other files in the folder are left and named.',
    );
    const help = flat(usageText());
    expect(help).not.toContain('the middle of the window to judge them');
    expect(help).not.toContain('whenever the driver finds that box again');
    expect(help).not.toContain('not scrolled for the shot when that box is already whole in the window');
    expect(help).not.toContain('afterwards the page is scrolled back as the step found it');
  });

  it('says that the scrolling of a text step, and of the shot of its words, sends the page no pointer movement, and that a region or control shot is not covered', () => {
    const seeing = part('What a person can see');
    expect(seeing).toContain(
      'From the first scroll of a text step until the page has drawn again after the scroll back, and from the scroll for a failure shot of the box that holds the words until the page has drawn again after that shot\'s scroll back, the pointer and mouse over, out, enter, leave and move events that the page moving under a resting pointer causes are stopped at the window, before the handlers of the document and its elements see them, so a popover that opens on hover is neither opened nor closed by that scrolling. A failure shot that outlines a region or a control is not covered (see Limits).',
    );
    expect(seeing).not.toContain('or of its failure shot');
    expect(seeing).toContain('fail expect-text and expect-no-text alike, and the result says which part a person sees and what hides the rest.');
  });

  it('states each limit of what is sampled or out of reach in one sentence', () => {
    const limits = part('Limits');
    for (const sentence of [
      "A line of text counts as cut off when 1 px or more of a character's width, or more than a fifth of its height at the top or at the bottom, is clipped.",
      'What covers text is checked at three points of each line, at half its height: both ends, a little inside, and the middle. A box that covers none of them is missed: a small one between them, or one over only the upper or lower part of the line.',
      'A list that draws only the rows near the window, such as All transactions, holds no other rows in the page: a row scrolled out of it fails expect-text and passes expect-no-text.',
      "Words in a box that scrolls are checked only when the driver can bring them whole into view: text placed directly in a scrolling box, or a line wider than that box, fails with 'could not be brought into the window'.",
      'A flex or grid box set to shorten its text draws no ellipsis, yet is read as if it drew one, so the letters an ellipsis would take, about three, are named as cut off though the screen shows them.',
      'A letter that runs past the start of the ellipsis by less than 1/64 px is named as seen.',
      "A signal that comes before the driver has loaded (on this machine, its first quarter second) ends it as it ends any program: nothing is printed or recorded, and the exit code is the signal's own.",
      'A box set to shorten its text whose line runs past it only by the padding, border or margin of an inline box around its last words, or by an icon after them, is read as drawing no ellipsis, though the browser draws one over the last letters.',
      'Text clipped by a box 2 px wide or high, or smaller, is taken as screen-reader-only text and passes with that note, even where a sliver of a letter is drawn.',
      'When a list draws its rows again as the driver scrolls and the same words are then in two rows, the step cannot be sure, and its message may name the place as the page outside the main area though the list is in the main area.',
      'A failure shot for which the page was scrolled shows whatever came to lie under the resting pointer in its hover look, so it can show words the page draws only on hover though the message says a person cannot see them.',
      'When the box that holds the words is not whole in the window, the shot is scrolled to it even where the step judged the words in place, so a popover that covered them can sit elsewhere in the shot and the shot can show them whole, and what rests under the pointer can stay out of its hover look after the shot.',
      'A failure shot that outlines a control or a region, as the shot of any other step that points at one does, and as expect-text, expect-no-text and wait-text do for a region with no such words to show, scrolls it into view when it is not wholly in view and leaves the page there; the hover events of that scroll are not stopped, so a popover that opens or closes on hover can open or close, and with --keep-going a later step sees the page as that shot left it; and the line naming the shot says scrolled to even when the page did not move.',
      'When the words cross elements that lie far apart, the box that holds them all can be larger than the window; the shot is then brought to the middle of that box and may show none of the words.',
      'A list that draws only the rows near the window, such as All transactions, can draw its rows again just after a scroll back, when the events are no longer stopped; the page then gets the hover events of the rows drawn again under the resting pointer after each look of a text step, or failure shot, that scrolled it.',
    ]) {
      expect(limits).toContain(sentence);
    }
    expect(limits).not.toContain('so a small box over a stretch between those points is missed');
  });
});
