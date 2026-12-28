import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
test("the Flisk side menu is asked for once signed in, and nowhere else", () => {
  expect(source.split("if(me){sideMenu();sideAnswers()}").length).toBe(2);
  expect(source.split(/window\.fliskMenu ?=(?!=)/).length).toBe(2);
});
test("the menu has every page of the console, and the header takes the column's language and theme buttons", () => {
  const nav = [...source.match(/const NAV=(\[\[.*\]\]);/)![1].matchAll(/\["(\w+)"/g)].map((m) => m[1]);
  const pictures = source.match(/const PICTURES=\{(.*?)\};/)![1];
  for (const page of nav) expect(pictures).toContain(`${page}:"`);
  expect(source).toContain('h("span",{class:"tools"},...tools())');
});
