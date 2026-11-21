// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { shouldHandleKey, type KeyEventLike } from './keys';

const ev = (key: string, target: EventTarget | null, extra: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, isComposing: false, target, ...extra,
});
const add = (html: string): Element => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as Element;
};
afterEach(() => {
  document.body.innerHTML = '';
});

describe('shouldHandleKey', () => {
  it('handles movement keys from the page body (focus lost) and from a button', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D', 'f', 'F']) {
      expect(shouldHandleKey(ev(key, document.body)), key).toBe(true);
      expect(shouldHandleKey(ev(key, add('<button>Restart</button>'))), `${key} on a button`).toBe(true);
    }
    expect(shouldHandleKey(ev('s', null))).toBe(true);
  });
  it('leaves Enter to a focused button, link or tab, and takes it elsewhere', () => {
    expect(shouldHandleKey(ev('Enter', add('<button>Restart</button>')))).toBe(false);
    expect(shouldHandleKey(ev('Enter', add('<a href="#x">x</a>')))).toBe(false);
    expect(shouldHandleKey(ev('Enter', add('<div role="tab">t</div>')))).toBe(false);
    expect(shouldHandleKey(ev('Enter', add('<div tabindex="0"></div>')))).toBe(true);
    expect(shouldHandleKey(ev('Enter', document.body))).toBe(true);
  });
  it('ignores typing in text fields', () => {
    for (const html of ['<input type="text">', '<textarea></textarea>', '<select><option>a</option></select>', '<div contenteditable="true"></div>']) {
      expect(shouldHandleKey(ev('s', add(html))), html).toBe(false);
      expect(shouldHandleKey(ev('Enter', add(html))), html).toBe(false);
    }
  });
  it('ignores keys inside an open dialog or a dialog role', () => {
    document.body.innerHTML = '<dialog open><div id="in" tabindex="0"></div></dialog><div role="dialog"><span id="r"></span></div>';
    expect(shouldHandleKey(ev('s', document.getElementById('in')))).toBe(false);
    expect(shouldHandleKey(ev('s', document.getElementById('r')))).toBe(false);
  });
  it('ignores modifier chords, handled events, composition and other keys', () => {
    expect(shouldHandleKey(ev('s', document.body, { ctrlKey: true }))).toBe(false);
    expect(shouldHandleKey(ev('s', document.body, { metaKey: true }))).toBe(false);
    expect(shouldHandleKey(ev('s', document.body, { altKey: true }))).toBe(false);
    expect(shouldHandleKey(ev('s', document.body, { defaultPrevented: true }))).toBe(false);
    expect(shouldHandleKey(ev('s', document.body, { isComposing: true }))).toBe(false);
    expect(shouldHandleKey(ev('x', document.body))).toBe(false);
    expect(shouldHandleKey(ev(' ', document.body))).toBe(false);
    expect(shouldHandleKey(ev('Tab', document.body))).toBe(false);
  });
});
