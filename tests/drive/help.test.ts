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
  it('opens What a person can see by saying these are the rules and Limits says where they go wrong, and states each rule as the code applies it', () => {
    const seeing = part('What a person can see');
    expect(seeing.startsWith(' What a person can see: These are the rules the driver applies; where a rule is known to go wrong, Limits says so. expect-text and wait-text')).toBe(true);
    for (const paragraph of [
      "These are the rules the driver applies; where a rule is known to go wrong, Limits says so. expect-text and wait-text look in an open modal dialog only, otherwise at the page without the app's sidebar: a navigation or aside, outside the main area and outside a dialog, that lies directly in a box that also holds the main area (see Limits). Add full after the quoted text to search the whole page, sidebar and the page behind a dialog included: expect-text \"Net Worth\" full. When a step names no region, a result that says where the words are names the place of words outside the main area, a dialog and the lists, popovers and messages open over a modal dialog by the navigation or aside nearest around them: when that one is the sidebar or lies in it, as the sidebar, with it in brackets; when it lies elsewhere and carries an aria-label, by that label; and when there is none, or it lies elsewhere with no aria-label, as the page outside the main area. expect-text and wait-text match whole words in the case given (see Limits for how touching is read), and pass only on text a person can see: not at 0% opacity, not a transparent colour, not clipped away (a box shown inline, or with display contents, clips nothing, whatever its overflow, as browsers draw it) or placed outside the page, and not covered. Words drawn through a clip-path (other than the screen-reader-only inset(50%)), a mask or a filter (other than drop shadows) on their element or on a box around it leave the step not sure, as the driver does not read what those draw. They match the page's own letters, not the capitals CSS may draw them in: \"Post-tax deductions\" matches a heading drawn as POST-TAX DEDUCTIONS. Whole words means that where the text you give starts or ends with a letter, a digit or an underscore, the page must not have another one touching it there. When the text holds a digit, the page also must not go on after it with a digit, or with a point or comma and a digit, nor have a digit, or a digit and a point or comma, straight before it; and where the text starts with a digit or a currency mark, the page must not have a minus sign (- or −) or a plus sign straight before it, or one of them and a currency mark; a - that itself follows a letter, a digit or a closing bracket is a hyphen there, not a minus sign. So expect-text \"$1,250\" fails on $1,250,000, on $1,250.75 and on −$1,250, \"1,250\" passes on $1,250, and \"20 years\" passes on 10-20 years; a failure on such a place says what the page shows there, with the characters that touch the words. All the places where the letters of the text occur in the place searched, in any case and inside longer words too, are found; those that are whole words in the case given are judged first, then the rest, at most 40 places in all, and the elements whose accessible names hold the letters are judged in the same order, at most 40 of them. Judging stops at the first place that is whole words in the case given, on show whole and within one block, since nothing after it can change the result. Places and names past those numbers are left unjudged: the result then says how many, expect-no-text fails as it cannot be sure the text is gone, and expect-text does not say the text is not shown as whole words while one of those left is whole words in the case given. Text reached by scrolling counts: when it is out of the window, the driver at once scrolls each box around it that a person can scroll, the page included, so that its letters (not the element that holds them) come to the middle of that box from top to bottom and into its view across, waits until the page has drawn again (two animation frames at least, so a popover placed by script has followed its word), and judges it where a person sees it then. The driver does not scroll a box around the words whose overflow on that axis is hidden or clip, which shows a person no way to scroll it; the failure shot of the box that holds the words scrolls with the browser's own call, which can also move such a box, and puts it back before it measures that box. Text in the window that looks covered is brought to the middle only when something over it sticks: when, for what covers it at one of the points checked (see Limits), the first box with position sticky or fixed, from that cover outwards, has position sticky, or has position fixed while that cover is not part of a dialog element or of an element whose role is dialog, alertdialog, menu, listbox or tooltip. Then its letters are also brought to the middle of each box around them that a person can scroll sideways, so a bar or a column that sticks, which the text scrolls under, is not a cover where the words can be brought to the middle, away from it (see Limits). Anything else drawn over the text is a cover and does not make the driver scroll, such as a popover, dialog, menu, list box or tooltip with one of those roles where the first box with position sticky or fixed, from the part of it over the text outwards, has position fixed. A box covers the text at a point when it draws there a background colour or picture of its own (inside the area its background-clip names: one clipped to the content box leaves the padding round it bare), a border or a border image, a backdrop filter, an image (an img element or an input of type image), video, canvas, frame or embedded object, a picture given as its content, or an SVG shape with a fill or a stroke, or when a layer it draws with ::before or ::after lies there with a background, a border or a border image, a shadow, or text or a picture as its content; a background clipped to text, of a box or of a layer, is not read as a cover, and a layer of the element that holds the words lies over them only when it is positioned and its z-index is not below zero, as only then does the browser draw it over that element's own text. A box, an SVG shape or a layer at 0% opacity, or inside a box at 0% opacity that does not also hold the words, draws nothing there and covers nothing. A cover in solid colours (a background in one solid colour, whether or not a picture is drawn on it, a solid border in one colour that no border image replaces, an SVG shape whose fill and stroke, where it has them, are so, not text and not drawn by a use element, or a layer with no text and such a background that, with its solid borders, fills all of its box) hides the words unless an opacity below 100% fades it, and only at a point where covers drawn so lie over the words at every height between a fifth of the height of the line from its top and a fifth from its bottom (of the letter, where each letter is read at its middle; see Limits), as a popover does under a line it draws across them and as two boxes that meet across the line do, and where such covers also lie over the words at half the height of the line across a stretch as wide as the letter at that point (see Limits). One cover drawn so at that point and straight above and below it at both of those heights is taken to lie over every height between them only when it is a box or a layer, not shown inline, whose own background colour is solid and fills it inside its border, with or without a picture drawn on it, with no clip-path on it or on a box around it that does not also hold the words. For any other cover, and so always for an SVG shape, an image, a canvas or a video and for a box drawn there only by its borders, the driver looks for covers drawn so every half pixel between those heights (see Limits). A thinner or narrower one, such as a line or an edge drawn through the words, along them or from top to bottom, otherwise leaves the step not sure; any other cover leaves the step not sure, and so does a background, a border or a shape that a box around the words itself paints over them; a layer such a box draws with ::before or ::after is judged as any other layer (see Limits). A cover drawn through a blend mode, a mask or a filter (other than drop shadows), on itself or on a box around it that does not also hold the words, leaves the step not sure, as the driver does not read what those draw. The driver does not read pictures: words with a picture drawn over them leave the step not sure, whatever it shows there. A picture is an img, canvas or video element, a frame, an embedded object, an SVG image element, an input of type image, what a box or a layer drawn with ::before or ::after shows as its content, its background image or its border image when that is an image, such as a url or a gradient, and the fill or stroke of an SVG shape when that is a gradient or a pattern. Where the same box or layer is a cover in solid colours at that point, as when its own solid background colour lies under its picture there, the words are hidden instead. A picture beside the words, or behind them as the ground of a box that holds them, changes nothing. If the page draws the words again while the driver scrolls, to judge them or other words, as a list that draws only the rows near the window may, a copy is judged in their place: the one copy of the same text, field value or accessible name, in an element of the same kind, in the nearest box around them that is still on the page, or, of several such copies, the one whose element lies where theirs did, moved by as much as the driver has scrolled. With no such copy, or when the page does not draw again within a second, the step cannot be sure, and the result names the place where the words were. After each expect-text, wait-text or expect-no-text step (the text steps) every box the driver scrolled to judge the words is scrolled back at once, and the page is given the same time to draw again. From the first scroll of a text step until the page has drawn again after the scroll back, and from the scroll for a failure shot of the box that holds the words until the page has drawn again after that shot's scroll back, the pointer and mouse over, out, enter, leave and move events that the page moving under a resting pointer causes are stopped at the window, before the handlers of the document and its elements see them, so a popover that opens on hover is neither opened nor closed by them. Nothing else is stopped, and no other failure shot is covered (see Limits). Words only partly on show, part of them cut off (by an ellipsis too) or covered, do not count as seen: expect-no-text fails on them, and expect-text fails unless the same words pass elsewhere in the place searched (whole and on show, or as screen-reader-only text; an accessible name counts only as said below); a failure about them says which part a person sees and what hides the rest. A box set to shorten its text with an ellipsis is taken to draw it when its own text, not text in a block inside it, runs past its content edge by more than 1/128 px (browsers lay out in steps of 1/64 px). A box that clamps its lines (display -webkit-box, -webkit-box-orient vertical and -webkit-line-clamp) and whose overflow across is hidden or clip is taken to draw one at the end of the last line it keeps when its own text has lines below that one, as browsers do. The letters that reach into the room an ellipsis takes at the end of its line are read as cut off by it, and the first character of a line is never taken as replaced by the ellipsis, only clipped by its box, as browsers draw it. A text field's value counts as shown when its field is, and so does its placeholder while the field is empty, read as the field's own drawn text; a placeholder is not read at all while the field holds text. expect-whole-values checks that a field shows all of its value. The values of date, time, datetime-local, month and week fields are left out: the page holds them in a fixed form (2026-11-03 for a date) and the browser draws them in its own (11/03/2026). When such a field in the place searched holds the text in its value, a failure of expect-text or wait-text says so and points at expect-value, which checks it, and expect-no-text fails as it cannot be sure the text is gone: the form the browser draws can hold the same letters, as 11/03/2026 holds 2026. Screen-reader-only text, aria-hidden text and accessible names pass with a note that says so. Text is screen-reader-only when what hides it is written the way such text is: a box placed with position absolute or fixed, 2 px or less both across and from top to bottom, that clips what it holds, or a box clipped with clip rect(0 0 0 0) (which clips only a box placed so) or with clip-path inset(50%), as the sr-only class and a visually hidden component are. Any other box that clips the words and is 2 px or less on a side it clips, whether or not it would scroll them, as a flex item squeezed to nothing by the boxes beside it is, hides them from a person: expect-text fails on them and expect-no-text passes, and the result names that box and the size it is squeezed to. A box that clips with overflow clip both ways is measured out to its overflow-clip-margin. That edge lies the length the value gives outside the box it names, the padding box unless it names the content box or the border box, and the box clips the words there too, though a line it shortens with an ellipsis still ends at its content box. Where the driver cannot read that value, words the box would clip at its content box leave the step not sure, and the same holds where the value is other than 0px and that box or a box around it is part of an SVG drawing or has a transform or a translate that does more than move it across the page, a scale other than 1, a rotate other than 0, an offset-path or a zoom other than 1. The accessible names read are an element's aria-label, the text its aria-labelledby points at, an image's alt text and a title; in each, every place where the letters of the text occur is tried, and one that is whole words in the case given is kept when there is one. A name passes once its element is on show at one of the points where covers are checked (see Limits), and only when the place searched holds no copy of the same words, as whole words in the case given, in the page's own text (which takes in field values, chosen options and placeholders): the page's own text comes first, so where such a copy is there the step passes or fails on those copies alone, and when it fails, a line under the failure names the first element whose name would have passed. Every result that found the text says what holds it, and all but a pass of expect-no-text say where it is.",
      "expect-no-text looks at an open modal dialog only (with full, at the page behind it too), otherwise at the whole page, and fails on the text in any case or as part of a word or of a longer or signed amount, shown or only partly hidden, and also when it is screen-reader-only text or an accessible name, or when the driver cannot be sure it is hidden or gone; it passes when it finds nothing, or only copies no person can see, and then says why. On a blank or still-loading page expect-no-text never passes: it fails with could not look unless it finds the text still shown. expect-text and wait-text fail there with could not look when they find nothing; text they find on show passes, with the words 'the page was still loading' when the loading skeleton is up.",
      "A click, fill, type, clear, select, drop, press, resize or theme step after which the app root is empty fails, and one after which the page did not settle says so and why: it kept changing, the driver had not seen a request to the dev server end, and it names the request, or the loading skeleton stayed. open and reload fail when the app root stays empty, or when the loading skeleton stays while no hold is on (see Holding requests).",
      'While a step runs, the driver marks the page: it gives attributes of its own, whose names begin with data-cairn-drive-, to the boxes that hold the words a text step judged, to the region a step names with in, and to an open dialog and the lists and popovers open over it; a failure shot draws its red outline in the page; and for each screenshot the browser hides the caret of every text field, in the page and in every frame of it. When the step ends, and again once its failure shot is taken, the driver takes all of that away, so none of it is left for the app or a later step to meet; where a step or its failure shot scrolled to show something, the page can stay scrolled (see Limits). Where the page, or a frame of it, does not answer for 5 seconds, the driver goes on without it, and a warn line says the marks may still be there.',
    ]) {
      expect(seeing).toContain(paragraph);
    }
  });

  it('says what the evidence folder holds, what a failure picture of a text step shows, and what the record names', () => {
    const evidence = part('Evidence');
    for (const paragraph of [
      "A run removes what the record in its folder lists and whatever bears one of the driver's own fixed or numbered names below, and refills it: index.html (one page to review the run: the claim, each step with what it did and saw, screenshots inline, failures marked), transcript.txt, drive-run.json, command.txt (the full command), replay.steps (the steps, ready to replay), files/ (a copy of every file handed to drop), console.txt (the app's console errors, warnings and page errors, also counted at the end of every run with the number of lines left out as known browser-shim noise), NN-snapshot.txt and NN-db.json (snapshot-<name>.txt and db-<name>.json for a step named with as, so the name holds when steps are added), NN-console.txt, your screenshots (always inside the folder), run.webm, compare.html with --compare-with, and failure-step-NN.png and .txt when a step fails. When the page does not answer for 5 seconds after a step failed, neither is made, and the lines under the step say so.",
      "The console step, expect-no-console-errors, expect-no-console-warnings and the console count at the end of a run leave out the lines scripts/drive/console-noise.ts names as known browser-shim noise, and each says how many lines it left out: the warnings the shim logs where the packaged app would show a dialog, give a folder, open or show a file, read or write a file, run a command or fetch through the app itself, and the lines, errors too, for the market prices a browser may not fetch. The words of such a warning that come as an error are not left out, nor is a line that says the saved database could not be loaded or kept.",
      "The shot outlines what failed in red when the driver can point at it (see Limits for where the outline does not show in the picture); where that thing reaches past an edge of the window, the outline runs just inside that edge. For expect-text, expect-no-text and wait-text that is the box holding the words the message is about, in or out of a region, when the driver finds that box again (where the page drew it again, the one copy of it, or the copy that lies in its place) and it takes up space; when it does not, nothing is outlined. The page is brought to that box for the shot when the step brought those words to the middle of their scrolling box to judge them, or when that box is not whole in the window, or is cut by a box around it that clips what it holds, and otherwise the shot is taken where the page is; after the shot the page is scrolled back as the step found it, and when the box is outlined the line naming the shot says whether the page was scrolled for it. A box that proves to take up no space, or that the page draws again as the shot scrolls to it, is scrolled to and back as any other box would be; nothing is then outlined and the line says nothing of the scroll. When one of those three steps names a region the driver found and has no such words to show, the region is outlined instead, as the control or region is that any other step points at; Limits says how such a shot is taken.",
      "Other files in the folder are left and named.",
      "A folder holding files the driver did not write and no record of its own, or one another run is writing to, is refused. The record names the commit and the uncommitted files git status lists when the run starts (see Limits), and says passed only when every step ran and passed.",
      "Paths on the command line are read from where you ran the command; paths in a steps file are read from that file's own folder.",
    ]) {
      expect(evidence).toContain(paragraph);
    }
  });

  it('opens Limits by saying the driver judges from boxes, styles and text, not the picture, and states each limit in its own sentences', () => {
    const limits = part('Limits');
    expect(limits.startsWith(' Limits: The driver judges what a person can see from the page')).toBe(true);
    for (const sentence of [
      "The driver judges what a person can see from the page's boxes, styles and text, not from the picture, so a result can be wrong in either direction. The cases known are listed here, and the list is not complete. When a result matters, look at a picture as well: the failure screenshot named under a failed step, or one taken with the screenshot step at any point.",
      "Touching is read in the page's own text, not on the screen: two boxes in one line of text (inline boxes) with no space between them in that text touch, whatever gap the screen shows, so words that end or begin at such a joint can fail expect-text as not whole words, as a name in one box and the word after it in the next, set apart on the screen by a margin only, do.",
      "A - straight after a mark that is not a letter, a digit or a closing bracket, such as the % of 5%-10% or the ° of 10°-20°, is read as a minus sign even where it joins two numbers: expect-text \"10%\" fails on 5%-10% and \"20°\" on 10°-20°, as not whole words.",
      "What expect-text and wait-text leave out as the sidebar is every navigation or aside, outside the main area and outside a dialog, that lies directly in a box that also holds the main area, as the app's own sidebar does. Another one placed so, such as a panel at the right of the main area, is left out too and called the sidebar; one in a box without the main area, such as a header, is searched, and a page with no main area has no sidebar.",
      "A line of text counts as cut off when 1 px or more of a character's width, or more than a fifth of its height at the top or at the bottom, is clipped.",
      'A box that clips words and is drawn larger or smaller by a transform or a zoom, its own or one on a box around it, or by the SVG drawing it lies in, is read as clipping them at its padding box, placed from its top left corner on the screen with the sizes it has before that; where it clips with overflow clip both ways and its overflow-clip-margin is other than 0px, words past its content box, placed the same way, leave the step not sure instead (see What a person can see). So words it shows whole can read as cut off or clipped away, and words it clips away as partly shown or as whole.',
      "What covers text is checked at three points of each line, at half its height: both ends, a little inside, and the middle. A box that covers none of them is missed: a small one between them, or one over only the upper or lower part of the line. The height of a line here runs from the top to the bottom of its letters' boxes, as the font sets them, not its line height.",
      "A line or an edge drawn through words at one of those points, along their middle or from top to bottom through a letter, leaves the step not sure though a person reads them, or, where the words are only partly on show, has the letters it crosses at their middle counted among those a person does not see: expect-text fails on them either way. How wide the covers at a point are is measured every half pixel at half the height of the line, so covers up to a pixel narrower than the letter there are taken as wide as it.",
      "Where the driver looks for covers every half pixel between a fifth of the height of the line from its top and a fifth from its bottom, a narrower gap between them can be missed.",
      "Words under a box that sticks are brought only to the middle of what scrolls them, or as near it as they go: where they still lie under it there, as at the start or the end of what scrolls them or under a box that sticks over its middle, and it hides them, expect-text fails on them as covered and expect-no-text passes on them, even where scrolling further would bring them out.",
      "A menu, list box, tooltip or dialog over the text is scrolled away from as a bar that sticks is when the first box with position sticky or fixed, from the part of it over the text outwards, has position sticky, as for one placed with position absolute in a bar that sticks, with no box with position fixed between them, or one with position fixed that holds a heading with position sticky over the text.",
      "A layer drawn with ::before or ::after counts as a cover at every point inside its box, though it may draw only a border there: words inside a ring drawn that way leave the step not sure. A layer that the element holding the words draws without position, in the flow of its text, is taken to lie beside or under them, so one moved over them by a negative margin is missed.",
      "Words drawn in the colour of what is behind them are not read as hidden: expect-text passes on them. A clip-path, mask or filter leaves the step not sure even where it leaves the words whole and plain to see, as a clip-path that cuts away only an empty edge, or a grayscale filter, does.",
      'An img, canvas or video element can draw its picture outside its own box, where its overflow is visible, or its overflow-clip-margin reaches past the box, and its object-fit or object-position takes the picture there. The driver sees such an element only where its box lies, so words under the part drawn outside it are not judged as under it: where nothing else covers them, expect-text passes on them though the picture hides them.',
      "When the text of one element is itself cut off or covered in part, which of its other characters a person sees is read at the middle of each; where words cross elements, an element that is clear at its three points and cut nowhere is named as seen whole, without that reading.",
      "A flex or grid box set to shorten its text draws no ellipsis, yet is read as if it drew one, so the letters an ellipsis would take, about three, are named as cut off though the screen shows them.",
      "A letter that runs past the start of the ellipsis by less than 1/64 px is named as seen.",
      "A box set to shorten its text whose line runs past it only by the padding, border or margin of an inline box around its last words, or by an icon after them, is read as drawing no ellipsis, though the browser draws one over the last letters.",
      "A box that clamps its lines but whose overflow across is visible, auto or scroll, one whose lines sit in a block inside it, and one given display -webkit-inline-box are read as drawing no ellipsis, though the browser draws one at the end of the last line kept: expect-text can pass on the letters it takes. A box given display flow-root by hand together with -webkit-box-orient vertical and -webkit-line-clamp is read as clamping, though the browser does not clamp it: where its overflow across is hidden or clip, the last letters of the last line that fits can be named as cut off by an ellipsis.",
      "Words in a box shown with display contents, which draws no box of its own, are not read: expect-text fails on them as not shown and expect-no-text passes on them, unless the step names a region inside that box.",
      "The text steps do not read words inside a shadow root: expect-text and wait-text fail on them as not shown, and expect-no-text passes on them though a person sees them. A region inside a shadow root is not found by in. A control inside an open one is found by its name, but expect-enabled takes the box that carries the shadow root for a cover over it and fails; a control inside a closed one is not found.",
      "What a date or time field draws, such as 11/03/2026, is not read either: expect-text \"11/03/2026\" fails on such a field and expect-no-text \"11/03/2026\" passes; check such a field with expect-value. Within the place searched, a date or time field that holds the text in its value keeps expect-no-text from passing even where a person cannot see the field, as at 0% opacity, clipped away or covered; such a field counts unless display none or visibility hidden keeps it from being drawn. The option a choice box shows, and the placeholder an empty text field shows, count as shown whenever the box is, also where the box cuts them off, and expect-whole-values looks at text fields only, not at choice boxes or date and time fields.",
      "When a list draws the row that holds the words again in another place, as one that adds rows above it or moves its rows while the driver scrolls does, and the same words are then in several rows, the step cannot be sure.",
      "A list that draws only the rows near the window, such as All transactions, holds no other rows in the page: a row scrolled out of it fails expect-text and passes expect-no-text.",
      "Just after the scroll back of a text step that scrolled a list which draws only the rows near the window, such as All transactions, when the events are no longer stopped, the page can still get hover events for the rows under the resting pointer.",
      "When the browser itself scrolls a control or text into view, as it may for click, fill, type, clear, select, drop, expect-enabled, expect-disabled and expect-contrast, and as it does for the failure shot of a control or region, that scroll can also move the content of a box around it that only hides what does not fit (overflow hidden) and shows a person no way to scroll it; the driver does not put such a box back, so the steps and screenshots after it see it moved: on Calculators at 800x600, after expect-contrast \"in today's dollars\" 4.5:1, a screenshot shows the Compound Interest headline with its $ cut off at the left.",
      "Words that take up more room, from top to bottom or across, than the box that scrolls them shows at once, as a long run of text over many lines can, cannot be brought whole into view and fail with 'could not be brought into the window', unless that box is 2 px or less on that side: such a box hides them (see What a person can see).",
      "expect-contrast, expect-enabled and expect-disabled scroll what they check into view when it is not wholly in view, pass or fail, and leave the page there, as click and fill do; the hover events of that scroll are not stopped.",
      "Only those hover events are stopped while a text step scrolls: the scroll events reach the page, so a popover that closes itself when the page scrolls is closed by a text step that scrolls.",
      "Only the actions (click, fill, type, clear, select, drop, press, resize and theme), open, reload, release-requests and the text steps check for an empty app root: when the app goes blank by itself between steps, screenshot, snapshot, expect-no-console-errors, expect-no-console-warnings and expect-no-sideways-scroll after that pass on the blank page, expect-one-main-area fails there as it finds no main area, and the next text step that finds nothing fails with could not look.",
      "hold-requests holds only http requests to the dev server that the page and its dedicated workers make: not WebSockets, and not what a shared worker asks for. A module the page has loaded already makes no new request, so a hold given after that holds nothing for it. The text is matched as plain letters anywhere in the address, so a short text can hold more than you meant; the line of each step and the record list every address held. Holding code the first screen needs leaves the app root empty: open and reload then fail as when the app does not start, and name the held requests. While a held request keeps the page, or a frame in it, from finishing its load, the browser gives no picture: screenshot fails after 30 seconds, and a step that fails then has no failure screenshot, only its text. A page or a module the server sends on to another address is matched by the address asked for only: the address it is sent on to is neither held nor named. A page that starts a shared worker never settles for the driver: it sees the worker's script asked for but never sees it arrive, so the steps after it say the page did not settle and name that request.",
      "expect-one-main-area counts the main areas at the moment it runs and does not watch, apart from the 5 seconds it gives a hidden one to come back (see Regions): to check the screen shown while code loads, hold that code with hold-requests first. It cannot tell whether an open dialog, menu or list is what hid the main area, so a main area left hidden for good passes while a modal dialog is open, or a menu or a list that the rest of the page is hidden behind. It does not look inside frames or shadow roots, it does not check that the main area has any size, and it does not check that everything a person sees lies inside the main area, so a page with a skip link, or with text the app draws outside it to measure a chart, passes.",
      "A failure shot for which the page was scrolled shows whatever came to lie under the resting pointer in its hover look, so it can show words the page draws only on hover though the message says a person cannot see them.",
      "When the box that holds the words is not whole in the window, the shot is scrolled to it even where the step judged the words in place, so a popover that covered them can sit elsewhere in the shot and the shot can show them whole, and what rests under the pointer can stay out of its hover look after the shot.",
      "A failure shot that outlines a control, a region or the text expect-contrast measured (the shot of any step other than expect-text, expect-no-text and wait-text that points at one, and of those three for a region with no such words to show) scrolls it into view when it is not wholly in view and leaves the page there. The hover events of that scroll are not stopped, so a popover that opens or closes on hover can open or close; with --keep-going a later step sees the page as that shot left it; and the line naming the shot, and its caption on the evidence page, say scrolled to even when the page did not move.",
      "When the box that holds the words is too large to show whole, as the nearest box around words that cross elements can be even where the pieces lie close together (the last line of one card and the title of the next), the shot is brought to the middle of that box and may show none of the words, as for words at the end of a long paragraph. The shot moves sideways only as far as it takes to show that box, so where the step brought the words in sideways, along a line wider than the box that scrolls it or out from under a column that sticks, the picture can leave them out or show them under that column.",
      "The red outline is drawn in the page itself: for words or a control inside a native dialog opened with showModal, or inside a box shown with the popover attribute, it lies under that box, and for a box no scrolling brings into the window it lies outside the picture; the shot then shows no outline though its line and the record say outlined.",
      "expect-contrast measures at both ends and the middle of each line of the text, not at every pixel, so a change of colour between those points is missed.",
      "A database expectation passes on the first settled read that matches; it does not watch for a change the app makes after that read.",
      "The uncommitted files are read once, from git status, when the run starts: a file saved while the run goes, and a file git ignores, is not named, though the dev server serves the files on disk.",
      "A shared worker's connections are not watched: they are neither blocked nor counted.",
      "The console steps and the console count at the end of a run hear what the page, its frames and their dedicated workers log; what a shared worker logs is not heard, and service workers are kept from starting. They read console errors and warnings and the errors the page throws, never console.info, console.log or console.debug. expect-no-console-errors and expect-no-console-warnings judge what was logged before they ran and do not wait, so a line the app logs after them is seen only by a later step and by the count at the end of the run. React's own warnings while the app runs in development, such as a list item with no key, come as console errors: expect-no-console-errors judges them, not expect-no-console-warnings.",
      "A signal that comes before the driver has loaded (on this machine, its first quarter second), or with --file - before it has read its steps from stdin to the end, ends it as it ends any program: nothing is printed or recorded, and the exit code is the signal's own.",
      "A signal before the dev server is ready leaves no record: the evidence folder is not touched yet, so a record already in it is from an earlier run, and the driver stops a server it was starting.",
      "The record of a run that was cut off before it could write it lists no files, and a step interrupted by a signal is given none: the screenshots and the snapshot and db files named with as that such a run or step saved stay in the folder, and the next run there names them among the files the driver did not write.",
      "A second Ctrl-C, a second or more after the first, leaves at once and shuts the browser, even one that stopped answering; if the record was not written yet, drive-run.json may still say running and index.html may be missing, so read that folder as a run that did not finish.",
    ]) {
      expect(limits).toContain(sentence);
    }
    expect(limits).not.toContain('so a small box over a stretch between those points is missed');
    expect(limits.indexOf('When the browser itself scrolls a control or text into view')).toBeGreaterThan(0);
    expect(limits.indexOf('When the browser itself scrolls a control or text into view')).toBeLessThan(limits.indexOf('Words that take up more room, from top to bottom or across, than the box that scrolls them'));
  });

  it('says in Holding requests what a hold holds, what open, reload and the actions say under it, and when release-requests fails', () => {
    expect(part('Holding requests')).toBe(
      ' Holding requests: hold-requests <part of address> holds every http request the page makes to the dev server whose address, its path and query, holds those letters anywhere, so a step can look at what the app shows while that code loads: hold-requests /src/pages/setup/SetupWizard.tsx, then open /setup, shows the loading screen. It can come before the first open and more than once, and the texts add up. The driver never holds its own requests: its dev stamp and the modules in scripts/drive/shim-hooks. The page\'s own document is never held either: when its address holds the letters too, hold-requests and each step that loads the page say so (see Limits for a page the server sends on to another address). The document of a frame in the page can be held. While a hold is on, open, reload and every action count the page as at rest once nothing in it has changed for 300 ms and every request still on its way is a held one. They pass and say which requests are held, or that nothing is held yet, and whether the page shows its loading screen; where it shows none while a request is held and its words are those it showed before the step, they say the app kept the page it had. An open of a feature still fails when the hold keeps the feature from being reached or from looking right, and every step that fails while a hold is on names the held requests. The text steps keep their rule: on a page that shows its loading screen, expect-text fails with could not look when it finds nothing. release-requests lets every held request go, ends every hold and waits for the page as an action does; it fails when nothing was held since the first hold-requests before it. A run that ends with a hold on lets the held requests go and says so, and the record lists each address held, with the step that held it and how it ended.',
    );
  });

  it('says in Regions what expect-one-main-area counts as a main area and when it passes', () => {
    expect(part('Regions')).toContain(
      'expect-one-main-area counts the main areas of the page: each main element whose role is not changed by a role attribute, and each element whose role is main, whatever the case of its letters, that is drawn, so not display none, not visibility hidden and with no hidden attribute on it or on a box around it, and not kept from being drawn by a closed details or content-visibility hidden. The role is read as the browser reads it, so a role of region or form with no name changes nothing. It passes when there is exactly one and, while the loading screen is up, the loading screen lies inside it. A main area hidden from assistive technology, by aria-hidden or inert on it or on a box around it or behind a dialog opened with showModal, counts only while a modal dialog is open over the page, or a menu or a list that the rest of the page is hidden behind too, and the result names it. With none open the step looks again for up to 5 seconds, as a dialog that is closing can hide the page a moment longer; then it fails and names where the aria-hidden or inert sits. Where another main area can be reached, the hidden one is left out instead, and a line under the result says where it is hidden. A tooltip does not count as open over the page, nor does a dialog, a menu or a list that is closing, draws nothing or is itself hidden from assistive technology, other than a dialog with a menu or a list open over it. A main area inside another counts as two. Its failure picture outlines the loading screen, the second main area, or the first one that cannot be reached.',
    );
  });

  it('says that under --keep-going any failed step other than an expect- step stops the run', () => {
    const flags = part('Flags');
    expect(flags).toContain('When an expect- step fails, note it and carry on; the run still exits 1 and lists every failed expectation at the end. Any other step that fails (wait-text, press, resize and theme too) still stops it.');
  });

  it('no longer says what the code does not bear out', () => {
    const help = flat(usageText());
    for (const clause of [
      "otherwise at the page without its sidebar navigation; add full after the quoted text",
      "still counts; the result says so and names the modal dialog open over it",
      "They match whole words in the case given, and pass only on text a person can see",
      "so a sticky bar the text scrolls under is not a cover",
      "tooltip or anything else drawn over the text is a cover",
      "as a list that draws only the rows near the window does,",
      "with none or several, or when the page does not draw again within a second",
      "After each text step every box the driver scrolled is scrolled back",
      "neither opened nor closed by that scrolling",
      "A failure shot that outlines a region or a control is not covered",
      "fail expect-text and expect-no-text alike",
      "by something inside it or by something it sits in:",
      "Every result says where the text is and what holds it.",
      "it passes on text no person can see and says why",
      "On a blank or still-loading page both fail with could not look.",
      "An action after which the app root is empty fails;",
      "A run removes what an earlier run wrote in its folder",
      "console errors and page errors, also counted",
      "warnings and page errors, also counted at the end of every run), NN-snapshot.txt",
      "app root stays empty or the loading skeleton stays.",
      "one after which the page did not settle says so; open and reload fail",
      "open, reload and the text steps check for an empty app root",
      "an SVG image element drawn over them leave the step not sure, whatever it shows there, unless",
      "unless that element's own background or border hides them there",
      "a background or a solid border in one colour, an SVG shape",
      "lies there with a background, a border, a shadow or text of its own",
      "whose own background is one solid colour that fills it inside its border",
      "npm run test:drive (about 8 minutes,",
      "npm run test:drive (about 11 minutes,",
      "expect-no-sideways-scroll after that pass on the blank page, and the next text step",
      "screenshot, snapshot, expect-no-console-errors and expect-no-sideways-scroll after that pass",
      "The shot outlines what failed in red when the driver can point at it. For",
      "(see Limits for where the outline does not show in the picture). For expect-text",
      "not whole in the window and inside every box around it that clips what it holds",
      "The record names the commit and every uncommitted file the run drove",
      "When words are only partly on show, which characters a person sees is read at the middle of each.",
      "A failure shot that outlines a control or a region, as the shot of any other step that points at one does",
      "When the words cross elements that lie far apart",
      "can draw its rows again just after a scroll back",
      "text placed directly in a scrolling box, or a line wider than that box, fails",
      "When a list draws its rows again as the driver scrolls and the same words are then in two rows",
      "its first quarter second) ends it as it ends any program",
      "A step that acts (open, click, fill, type, clear, select, drop) still stops it.",
      'the middle of the window to judge them',
      'whenever the driver finds that box again',
      'not scrolled for the shot when that box is already whole in the window',
      'afterwards the page is scrolled back as the step found it',
      'or of its failure shot',
      'is scrolled to and back all the same',
      'it is searched only with full, and the result calls it the sidebar',
      'Whole words means only this',
      'any other character ends a word',
      'So an amount is also found inside a longer or signed one',
      'the result shows it only by the word inside and up to 60 characters of the text that holds it',
      'Where the sign or the rest of an amount sits in a box of its own',
      'see Limits for where a word ends',
      "A title, an image's alt text and a field's placeholder count as accessible names",
      "whether it is drawn in an empty field or not drawn because the field holds text",
      "the result then names the field by its placeholder",
      "A name also passes, with that note, while the same words drawn inside its own element are wholly hidden",
      "A name is matched only at the first place where the letters of the text occur in it",
      "only the first that holds the letters is tried",
      "unless the same words are drawn, only partly on show, by that element",
      "A name on any other element still passes",
      "as screen-reader-only text or as an accessible name); a failure about them",
      "A date or time field's value is read as the page holds it, not as the browser draws it",
      "expect-text \"2026-11-03\" passes on a field that shows 11/03/2026",
      "is read as plain clipping of the lines below",
      "the letters its ellipsis replaces at the end of the last line kept are named as seen",
      "After judging the words, and after the shot of the box that holds them, a text step puts such a box back",
      "where it has scrolled to the words it judges them",
      "words on the first line of a clamped box can fail with 'could not be brought into the window'",
      "and the shot can show the lines shifted inside the box",
      "passes there as drawn text while the card is below the window",
      "Only the first 30 places in page order",
      "and accessible names only until 40 places and names are found in all",
      "the result does not say that places were left out",
      "see Limits for how touching is read and how many places are judged",
      "press, resize and theme do neither",
      "press, resize and theme wait for the page as the other actions do but do not look at it afterwards",
      "they pass on an app root that went empty and say nothing when the page did not settle",
      "so a run can end passed on a blank app",
      "a failure of expect-text or wait-text and a pass of expect-no-text say so",
      "or when the driver cannot be sure it is hidden;",
      "or one of them and a currency mark. So expect-text",
      "on −$1,250, and \"1,250\" passes on $1,250;",
      "-webkit-line-clamp) is taken to draw one at the end of the last line it keeps",
      'A cover is a box with a background colour or picture of its own',
      'An SVG shape, a border, and a layer that a box draws with ::before or ::after are not seen as covers',
      'so expect-text can pass on words under one of them',
      'tooltip or any other box with a background drawn over the text is a cover (see Limits for what is not seen as one)',
      'Words cut away by a clip-path (other than the screen-reader-only inset(50%)), by a mask or by a filter',
      'Words inside an inline box that carries overflow other than visible are read as clipped away',
      'is read from its old element and reported as drawn at 0% opacity',
      'Words under a bar that sticks at the side of a box that scrolls sideways are not brought out from under it',
      'that is the Setup progress bar too',
      'and the result calls it the sidebar',
      'With no such copy, for a field\'s value or an accessible name, or when the page',
      'as it cannot for a field\'s value or an accessible name in a row the list draws again',
      'words out of view near the start or the end of one element taller than that box shows',
      'text placed directly in a scrolling box and scrolled out of its view',
      'the driver brings it to the middle of its scrolling box at once',
      'Bringing words to the middle moves only boxes a person can scroll',
      'sidebar navigation (see Limits for what is taken as one)',
      'or sits in a box that sticks (position sticky), so a sticky bar the text scrolls under, up or down, is not a cover',
      'its message may name the place as the page outside the main area though the list is in the main area',
      'the one copy of the same text in the nearest box around it that is still on the page is judged',
      'If the page draws the words again as they are scrolled to',
      'hides the words unless an opacity below 100% fades it; any other cover leaves the step not sure',
      'names any other navigation or aside that has a name',
      'or sits in a box that sticks (position sticky, or position fixed outside a dialog element',
      'which the text scrolls under, is not a cover; a popover',
      'and so does anything a box around the words paints over them',
      'an SVG shape filled and stroked so',
      'or any other box drawn over the text that does not stick, is a cover, and the driver does not scroll away from it',
      'with one of those roles that has position fixed itself',
      'that has position sticky, or lies in a box that has it with no box with position fixed between them',
      'Words at the start or the end of what scrolls them, which cannot be brought to its middle',
      'expect-text fails on them as it cannot be sure a person sees them',
      "from the line's top and from its bottom; a thinner one",
      'a thinner one, such as a line or an edge drawn through the words, and any other cover leave the step not sure',
      'Words that no one cover hides on its own, as where two boxes with no solid box behind them meet across the line',
      'unless a cover under it there hides them so',
      'Words hidden by more than one cover leave the step not sure',
      'Text clipped by a box 2 px wide or high, or smaller, is taken as screen-reader-only text',
      'even where a sliver of a letter is drawn',
      'box shown inline clips nothing, whatever its overflow',
      'A thinner one, such as a line or an edge drawn through the words, otherwise leaves the step not sure',
      'A line or an edge drawn through the middle of words at one of those points',
      'or an image, video, canvas or frame, hides the words',
      'and only at a point where it is also drawn so straight above and below that point',
      'the driver does not look between them and takes it to hide the words all the way',
      'where one such cover, other than an SVG shape, is drawn at the middle and at both of those heights',
      'found "Work & pay" in navigation "Setup progress"',
      'on Goals "Joint Checking" is followed at once by "updated"',
      'a page with no main area, such as the Setup wizard, has no sidebar',
      '"click Open console"',
      'fill "Monthly budget" 500',
      "expect-contrast \"Enter last month's balances\"",
      'does more than move it or make it larger or smaller, and the browser lets the page read it',
      'Any other box 2 px or less across or from top to bottom that clips the words',
      "cannot be brought whole into view and fail with 'could not be brought into the window'.",
      'when the picture fills its box (object-fit fill), no transform on that box',
      'and the browser lets the page read it, as it does not for an image from another site: a solid pixel hides the words there',
      'is measured at its size before the transform, and so is the length of its overflow-clip-margin',
      'unless its overflow-clip-margin names its border box, which is then read as the screen draws it',
      'either way the length of that margin is not scaled',
      'and words it clips away as partly shown.',
      'The driver reads the pixel of an image, a canvas or a video',
      'or an image, canvas or video whose own pixel there the driver reads as solid',
      'Then a solid pixel hides the words there',
      'a clear pixel of a canvas or a video',
      'only when these properties leave the picture drawn as its file holds it',
      'a mirror or anything in 3D is more',
      'a mirror\'s holds -1',
      'and none of those boxes has a rotate or an offset-path other than none',
      'see Limits for a picture that moves, a poster, an image given at another density',
      'A picture that moves, as an animated GIF or PNG does, is read from its first frame',
      'a video that shows its poster is read from its frame',
      'as a srcset entry marked 2x does, is read at the wrong place in its file',
      'an SVG picture in a box of another shape than its file gives is drawn by its file',
      'while the driver reads it as if stretched to fill the box',
      'or as found where the picture hides them',
      'the lines the shim logs where the packaged app would show a dialog',
      'the browser hides the caret of every text field. When the step ends',
    ]) {
      expect(help).not.toContain(clause);
    }
  });

  it('quotes, in its opening, a whole step and one argument with names the app shows, and gives examples that run on the seeded app', () => {
    const help = flat(usageText());
    expect(help).toContain(
      'Quote a whole step, or one argument, when it holds spaces that matter or a word that is also a step name: "expect-text Grant type", or fill "balance for Joint Checking" 2000. A quote that is never closed, or quoted text followed by more words, is refused.',
    );
    expect(help).toContain('npm run drive -- --keep-going open monthly-check-in resize 1024x700 theme dark expect-no-sideways-scroll expect-contrast "Confirm last month\'s values" 4.5:1 screenshot monthly.png full');
    expect(help).toContain('npm run drive -- open update-balance expect-one-main-area expect-no-console-warnings');
    expect(help).toMatch(/ wait-text <text> \[full\] +Wait until the text is shown, up to --timeout; full after quoted text searches the sidebar and the page behind a modal dialog too\. /);
  });

  it('ends by saying how the driver checks itself, about how long that takes as last timed, and on which ports', () => {
    expect(usageText().trimEnd().split('\n').at(-1)).toBe(
      'The driver checks itself with: npm run test:drive (about 14 minutes, on ports 1832 and 1833; nothing is left running).',
    );
  });

  it('wraps What a person can see, Evidence and Limits at 99 columns or fewer', () => {
    const text = usageText();
    for (const title of ['What a person can see', 'Evidence', 'Limits']) {
      const start = text.indexOf(`\n${title}:\n`);
      const end = text.indexOf('\n\n', start + 1);
      for (const line of text.slice(start + 1, end).split('\n')) {
        expect(line.length, line).toBeLessThanOrEqual(99);
      }
    }
  });
});
