import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

test('the Flisk side menu is asked for once signed in, and nowhere else', () => {
  const source = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  expect(source.split("if(me){window.fliskMenu={folded:true}").length).toBe(2);
  expect(source.split(/window\.fliskMenu ?=(?!=)/).length).toBe(2);
});
