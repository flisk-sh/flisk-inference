#!/usr/bin/env bun
// Stands in for the claude program. The last message picks what it does; "echo" prints what it was given.
const input = await Bun.stdin.text();
const out = (o) => console.log(JSON.stringify(o));
const init = (extra = {}) => out({ type: "system", subtype: "init", tools: [], mcp_servers: [], slash_commands: [], skills: [], plugins: [{ path: "builtin" }], ...extra });
const delta = (text) => out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const says = (w) => input.includes(`do:${w}`);
if (says("tools")) { init({ tools: ["Bash"] }); delta("leak"); await Bun.sleep(5000); }
else if (says("mcp")) { init({ mcp_servers: [{ name: "x" }] }); delta("leak"); await Bun.sleep(5000); }
else if (says("noinit")) { delta("leak"); await Bun.sleep(5000); }
else if (says("loggedout")) { init(); out({ type: "result", is_error: true, result: "Not logged in · Please run /login" }); }
else if (says("crash")) { init(); process.exit(3); }
else if (says("hang")) { init(); delta(`pid:${process.pid}`); await Bun.sleep(20000); }
else if (says("nodelta")) { init(); out({ type: "result", is_error: false, result: "whole" }); }
else { init(); delta(JSON.stringify({ input: input.replaceAll("\u200b", "<zw>"), argv: process.argv.slice(2), env: process.env, cwd: process.cwd() })); delta("a@\u200bb"); out({ type: "result", is_error: false, result: "x" }); }
