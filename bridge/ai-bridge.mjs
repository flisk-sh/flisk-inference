#!/usr/bin/env node
// Use an AI you are signed in to on this computer (Claude) from chat.flisk.si. See bridge/README.md.
//   bun bridge/ai-bridge.mjs            start it (node works too)
//   bun bridge/ai-bridge.mjs --rotate   start it with a new secret: every connected browser is disconnected
//   bun bridge/ai-bridge.mjs --allow-origin http://127.0.0.1:3000   also answer a server on this computer (repeatable; see docs/adr/0003)
import { homedir } from 'node:os';
import { join } from 'node:path';
import { allowedOriginsFrom, createBridge, loadToken, ORIGIN, PORT, tokenFile } from './core.mjs';

const dir = join(homedir(), '.flisk-ai-bridge');
let allowOrigins;
try { allowOrigins = allowedOriginsFrom(process.argv.slice(2)); } catch (e) { console.error(String(e.message).replace(/[\r\n]/g, ' ')); process.exit(1); }
const token = loadToken(dir, process.argv.includes('--rotate'));
const local = allowOrigins.length
  ? `\nAlso answering local servers at: ${allowOrigins.join(', ')}\nThey must send that Origin and the token. The token is in ${tokenFile(dir)} (only you can read it; give a program access only if you trust it).\n`
  : '';
createBridge({ token, allowOrigins })
  .on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use by another program. Close it and run this again.` : `The bridge could not start: ${String(e.message).replace(/[\r\n]+/g, " ")}`);
    process.exit(1);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`The AI bridge is running. Keep this window open.\n\nFirst time in a browser? Open this link in Chrome. It is secret, so do not share it:\n${ORIGIN}/ai-login#pair=${token}\n${local}`));
