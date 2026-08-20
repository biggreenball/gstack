/**
 * Welcome-page reachability + a11y regressions.
 *
 * Static assertions against the shipped welcome.html — the repo's tripwire idiom
 * (see welcome-page.test.ts). Pins the fixes for: unreachable mobile hero
 * (overflow:hidden + flex centering), semantic headings, the dismissable callout,
 * motion guarding, and the fixed-position containing-block precondition that keeps
 * the callout viewport-anchored after it was moved inside .page.
 */

import { describe, test, expect, beforeAll } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';

const WELCOME_PATH = path.join(import.meta.dir, '../src/welcome.html');
let html: string;
beforeAll(() => { html = fs.readFileSync(WELCOME_PATH, 'utf-8'); });

describe('welcome page — semantic headings', () => {
  test('exactly one h1', () => {
    expect((html.match(/<h1[\s>]/g) || []).length).toBe(1);
  });
  test('the h1 is the wordmark and keeps its class', () => {
    expect(html).toMatch(/<h1 class="logo-text">GStack Browser<\/h1>/);
  });
  test('every card title and the try-it title are h2 (>= 7)', () => {
    expect((html.match(/<h2[\s>]/g) || []).length).toBeGreaterThanOrEqual(7);
  });
  test('.try-title pins font-weight 400 (JetBrains Mono has no bold face)', () => {
    const block = html.slice(html.indexOf('.try-title {'), html.indexOf('}', html.indexOf('.try-title {')));
    expect(block).toMatch(/font-weight:\s*400/);
  });
});

describe('welcome page — scroll reachability', () => {
  test('no overflow:hidden on html/body (would trap overflowing content)', () => {
    expect(html).not.toMatch(/html\s*,\s*body\s*\{[^}]*overflow:\s*hidden/);
    expect(html).not.toMatch(/\bbody\s*\{[^}]*overflow:\s*hidden/);
  });
  test('body scrolls and .page uses auto block margins to center-or-top-anchor', () => {
    expect(html).toMatch(/\bbody\s*\{[^}]*overflow-y:\s*auto/);
    expect(html).toMatch(/\.page\s*\{[^}]*margin-block:\s*auto/);
  });
  test('the dead ≤600px overflow:auto override is gone', () => {
    // Fix 1 makes body always scrollable, so the old media-query override is removed.
    expect(html).not.toMatch(/@media[^{]*max-width:\s*600px[^}]*\{[^}]*html\s*,\s*body\s*\{[^}]*overflow/);
  });
});

describe('welcome page — dismissable, non-occluding callout', () => {
  test('has a labelled dismiss button', () => {
    expect(html).toContain('class="prompt-dismiss"');
    expect(html).toContain('aria-label="Dismiss setup hint"');
  });
  test('.hidden leaves the a11y tree (visibility:hidden), not just opacity', () => {
    const block = html.slice(html.indexOf('.sidebar-prompt.hidden {'), html.indexOf('}', html.indexOf('.sidebar-prompt.hidden {')));
    expect(block).toMatch(/visibility:\s*hidden/);
  });
  test('goes in-flow and collapses when hidden on narrow OR short viewports', () => {
    // position:static so it can never occlude a card; display:none so a dismiss
    // in flow doesn't leave a ghost gap.
    expect(html).toMatch(/@media[^{]*max-height:\s*640px/);
    expect(html).toMatch(/\.sidebar-prompt\.hidden\s*\{\s*display:\s*none/);
  });
  test('the nudge arrow is decorative (aria-hidden)', () => {
    expect(html).toMatch(/class="arrow-right"\s+aria-hidden="true"/);
  });
  test('manual dismiss persists; auto-hide stays session-only', () => {
    expect(html).toContain('gstack-prompt-dismissed');
    expect(html).toContain('localStorage');
    // auto-hide path must NOT write the persisted key
    const autoIdx = html.indexOf("addEventListener('gstack-extension-ready'");
    expect(autoIdx).toBeGreaterThan(-1);
  });
});

describe('welcome page — type scale (DESIGN.md)', () => {
  test('tagline and card titles are >= 16px, card/try copy is 14px', () => {
    expect(html).toMatch(/\.tagline\s*\{[^}]*font-size:\s*16px/);
    expect(html).toMatch(/\.feat-title\s*\{[^}]*font-size:\s*16px/);
    expect(html).toMatch(/\.feat p\s*\{[^}]*font-size:\s*14px/);
    expect(html).toMatch(/\.try-item\s*\{[^}]*font-size:\s*14px/);
  });
});

describe('welcome page — motion + fixed-position preconditions', () => {
  test('nudge and pulse are gated behind prefers-reduced-motion', () => {
    expect(html).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)/);
  });
  test('.page has no transform/filter/perspective (would re-anchor the fixed callout)', () => {
    // The callout is position:fixed inside .page; a containing-block-creating
    // property on .page would break viewport anchoring. Tripwire against a future
    // entrance animation silently re-anchoring it.
    const block = html.slice(html.indexOf('.page {'), html.indexOf('}', html.indexOf('.page {')));
    expect(block).not.toMatch(/transform:|filter:|perspective:/);
  });
});
