import { act, fireEvent } from '@testing-library/react';

type Caret = 'all' | 'start' | 'end';

export function typingIn(box: HTMLInputElement, { dropsTrailingPoint = false } = {}) {
  const native = Object.getOwnPropertyDescriptor(box, 'value')!;
  const bare = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  const reported = () => native.get!.call(box) as string;
  let drawn = box.value;
  let from = drawn.length;
  let to = drawn.length;
  const put = (caret: Caret) => {
    from = caret === 'end' ? drawn.length : 0;
    to = caret === 'start' ? 0 : drawn.length;
  };
  Object.defineProperty(box, 'value', {
    configurable: true,
    get: reported,
    set(text: string) {
      native.set!.call(box, text);
      drawn = reported();
      put('end');
    },
  });
  box.select = () => put('all');

  const change = (text: string, inputType: string, data: string | null) => {
    if (text === '' && from === to) return;
    const next = drawn.slice(0, from) + text + drawn.slice(to);
    from = to = from + text.length;
    drawn = next;
    bare.set!.call(box, dropsTrailingPoint && /\d\.$/.test(next) ? next.slice(0, -1) : next);
    fireEvent(box, new InputEvent('input', { bubbles: true, inputType, data }));
  };

  const api = {
    get drawn() {
      return drawn;
    },
    focus(caret: Caret = 'all') {
      if (document.activeElement !== box) act(() => box.focus());
      put(caret);
      return api;
    },
    click(caret: Exclude<Caret, 'all'> = 'start') {
      fireEvent.mouseDown(box);
      if (document.activeElement !== box) act(() => box.focus());
      put(caret);
      fireEvent.mouseUp(box);
      fireEvent.click(box);
      return api;
    },
    key(name: string) {
      fireEvent.keyDown(box, { key: name });
      if (name === 'Backspace') {
        if (from === to && from > 0) from -= 1;
        change('', 'deleteContentBackward', null);
      } else {
        change(name, 'insertText', name);
      }
      fireEvent.keyUp(box, { key: name });
      return drawn;
    },
    type(text: string) {
      return [...text].map((ch) => api.key(ch));
    },
    typeOver(text: string) {
      api.focus('all');
      return api.type(text);
    },
    paste(text: string) {
      change(text, 'insertFromPaste', text);
      return drawn;
    },
    arrow(direction: 'ArrowUp' | 'ArrowDown') {
      fireEvent.keyDown(box, { key: direction });
      const by = direction === 'ArrowUp' ? 1 : -1;
      if (box.step === 'any') bare.set!.call(box, String(Number(reported()) + by));
      else if (by === 1) box.stepUp();
      else box.stepDown();
      drawn = reported();
      put('end');
      fireEvent(box, new Event('input', { bubbles: true }));
      fireEvent(box, new Event('change', { bubbles: true }));
      fireEvent.keyUp(box, { key: direction });
      return drawn;
    },
    leave() {
      fireEvent(box, new Event('change', { bubbles: true }));
      act(() => box.blur());
      return drawn;
    },
  };
  return api;
}
