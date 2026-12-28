import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..", "..");
const html = readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8");

// docs/gel.json names the event that means a visitor made a key. Without it on the page, nobody counts as finished.
it("tells the visitor counter about a new key only after the server made it", () => {
	const { event } = JSON.parse(readFileSync(join(root, "docs", "gel.json"), "utf-8")).finished;
	for (const name of event) {
		const said = html.indexOf(`window.flisk?.("${name}")`);
		const made = html.lastIndexOf('await api("/api/keys",{method:"POST"', said);
		expect(said).toBeGreaterThan(0);
		expect(made).toBeGreaterThan(0);
		expect(html.slice(made, said)).not.toContain("catch");
	}
});
