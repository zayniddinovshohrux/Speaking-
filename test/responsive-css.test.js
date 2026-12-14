// Static contract for the responsive rules in styles.css. jsdom has no
// layout engine, so viewport behaviour is pinned by asserting the rules
// that prevent the known overflow classes exist and stay in the right
// breakpoint. Visual rendering itself still needs a real browser.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../client/src/styles.css', import.meta.url)), 'utf8');

const mediaBlock = (query) => {
  const start = css.indexOf(`@media ${query}`);
  expect(start, query).toBeGreaterThan(-1);
  return css.slice(start);
};

describe('global overflow guards', () => {
  it('wraps long unbroken strings instead of overflowing', () => {
    expect(css).toContain('overflow-wrap: break-word');
  });

  it('lets flex/grid children shrink below content size', () => {
    expect(css).toContain('.row > *, .grid > *, .stack > * { min-width: 0; }');
  });

  it('gives listing tables a scroll container', () => {
    expect(css).toContain('.table-wrap { overflow-x: auto;');
  });
});

describe('≤960px rules', () => {
  const block = mediaBlock('(max-width: 960px)');

  it('pins the notifications panel as a fixed sheet within the viewport', () => {
    expect(block).toContain('.topbar-actions .card');
    expect(block).toContain('position: fixed !important');
    expect(block).toContain('width: min(320px, calc(100vw - 24px)) !important');
  });

  it('uses two columns for stats grids on tablet widths', () => {
    expect(block).toContain('.cols-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
  });

  it('uses 16px form text so iOS does not zoom on focus', () => {
    expect(block).toContain('body .input, body textarea, body select { font-size: 16px; }');
  });

  it('hides the chat list when a conversation is open and shows the back link', () => {
    expect(block).toContain('.chat-layout.has-active .chat-list { display: none; }');
    expect(block).toContain('.chat-back');
  });
});

describe('≤640px rules', () => {
  const block = mediaBlock('(max-width: 640px)');

  it('stacks two/three column grids to one', () => {
    expect(block).toContain('.cols-2, .cols-3 { grid-template-columns: 1fr; }');
  });

  it('spans toasts across the screen instead of clipping them', () => {
    expect(block).toContain('.toast-stack { left: 12px; right: 12px; }');
    expect(block).toContain('.toast { max-width: none; }');
  });

  it('caps the transcript popover height with scrolling', () => {
    expect(block).toContain('.popover { max-height: 50dvh; overflow-y: auto; }');
  });

  it('keeps modals inside small viewports', () => {
    expect(block).toContain('.modal { max-height: calc(100dvh - 20px); }');
  });
});
