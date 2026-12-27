import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const page = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
const count = (html: string, tag: string) => (html.match(new RegExp(`<${tag}(?:\\s|>)`, 'g')) || []).length;

describe('headings', () => {
  test('the home page has exactly one h1, before every h2', () => {
    const html = page('home.html');
    expect(count(html, 'h1')).toBe(1);
    expect(html).toContain('<h1>One key for <span class="px">every model</span> you use</h1>');
    expect(html.indexOf('<h1')).toBeLessThan(html.indexOf('<h2'));
  });

  test('every section of the home page after the hero has an h2', () => {
    const sections = page('home.html').split('<section').slice(2);
    expect(sections.length).toBe(8);
    for (const s of sections) expect(count(s, 'h2')).toBe(1);
  });

  test('the console has one h1 before its script runs', () => expect(count(page('index.html'), 'h1')).toBe(1));
});
