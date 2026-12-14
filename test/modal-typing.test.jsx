// @vitest-environment jsdom
// Regression test for the popup typing bug: Modal's focus effect re-ran on
// every render (callers pass inline onClose) and yanked focus to the first
// focusable element in DOM order — the X close button in modal-head —
// after the first keystroke. Typing must stay in the field being edited.

import { describe, expect, it, afterEach } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Modal } from '../client/src/components.jsx';
import { setLanguage } from '../client/src/i18n.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
setLanguage('en');

// Mimics real callers: inline onClose (new identity on every render).
function Harness({ withFooterInput = false }) {
  const [open, setOpen] = useState(true);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  if (!open) return null;
  return (
    <Modal
      title="Test popup"
      onClose={() => setOpen(false)}
      footer={withFooterInput ? <button type="button">Save</button> : undefined}
    >
      <input aria-label="first field" value={first} onChange={(e) => setFirst(e.target.value)} />
      <input aria-label="second field" value={second} onChange={(e) => setSecond(e.target.value)} />
    </Modal>
  );
}

async function mount(props) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(<Harness {...props} />); });
  return { el, unmount: () => act(() => root.unmount()) };
}

// Controlled-input typing: bypass React's value tracker, then fire input.
function typeInto(input, text) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, text);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

const field = (el, label) => el.querySelector(`input[aria-label="${label}"]`);

afterEach(() => { document.body.innerHTML = ''; });

describe('Modal popup typing', () => {
  it('keeps focus and accepts consecutive characters in the second field', async () => {
    const { el, unmount } = await mount();
    const second = field(el, 'second field');
    const closeBtn = el.querySelector('.modal-head button');

    await act(async () => { second.focus(); });
    expect(document.activeElement).toBe(second);

    await act(async () => { typeInto(second, 'h'); });
    // After the first keystroke's re-render, focus must still be in the field.
    expect(document.activeElement).toBe(second);
    expect(document.activeElement).not.toBe(closeBtn);

    await act(async () => { typeInto(second, 'hi'); });
    await act(async () => { typeInto(second, 'hix'); });
    expect(second.value).toBe('hix');
    expect(document.activeElement).toBe(second);
    await unmount();
  });

  it('accepts consecutive characters in the first field too', async () => {
    const { el, unmount } = await mount();
    const first = field(el, 'first field');
    await act(async () => { first.focus(); typeInto(first, 'ab'); });
    await act(async () => { typeInto(first, 'abc'); });
    expect(first.value).toBe('abc');
    expect(document.activeElement).toBe(first);
    await unmount();
  });

  it('focuses the first body field (not the X close button) on open', async () => {
    const { el, unmount } = await mount();
    expect(document.activeElement).toBe(field(el, 'first field'));
    await unmount();
  });

  it('still closes on Escape (keyboard shortcut outside/inside fields intact)', async () => {
    const { el, unmount } = await mount();
    await act(async () => {
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(el.querySelector('.modal')).toBeNull();
    await unmount();
  });
});
