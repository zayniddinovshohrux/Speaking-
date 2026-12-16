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

describe('PWA manifest installability contract', () => {
  const readPublic = (rel) => readFileSync(fileURLToPath(new URL(`../client/public/${rel}`, import.meta.url)));

  it('manifest is valid JSON with the required standalone fields', () => {
    const manifest = JSON.parse(readPublic('manifest.json').toString('utf8'));
    expect(manifest.name).toBe('Speaking+');
    expect(manifest.short_name).toBe('Speaking+');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#EB0000');
    expect(manifest.theme_color).toBe('#EB0000');
    expect(manifest.orientation).toBe('portrait');
    expect(manifest.prefer_related_applications).toBe(false);
  });

  it('declares real PNG icons at 192 and 512, including a maskable purpose', () => {
    const manifest = JSON.parse(readPublic('manifest.json').toString('utf8'));
    expect(Array.isArray(manifest.icons)).toBe(true);
    const has = (size, purpose) =>
      manifest.icons.some((i) => i.sizes === size && i.type === 'image/png' && (i.purpose || '').split(' ').includes(purpose));
    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);

    // Each declared file exists and its PNG IHDR really says those dimensions.
    for (const icon of manifest.icons) {
      const buf = readPublic(icon.src.replace(/^\//, ''));
      expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(buf.readUInt32BE(16)).toBe(w);
      expect(buf.readUInt32BE(20)).toBe(h);
    }
  });

  it('ships a service worker that bypasses API/realtime traffic', () => {
    const sw = readPublic('sw.js').toString('utf8');
    expect(sw).toContain("startsWith('/api/')");
    expect(sw).toContain("startsWith('/socket.io')");
    expect(sw).toContain("startsWith('/ws')");
    expect(sw).toContain("request.method !== 'GET'");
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
    expect(block).toContain('.modal { width: 100%; max-height: 92dvh; border-radius: 20px 20px 0 0; border-bottom: 0; }');
  });

  it('gives an open conversation a full-height mobile layout', () => {
    expect(block).toContain('.chat-layout.has-active { height: calc(100dvh - 144px); }');
  });
});
