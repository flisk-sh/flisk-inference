#!/usr/bin/env node
// Use an AI you are signed in to on this computer (Claude) from chat.flisk.si. See bridge/README.md.
//   bun bridge/ai-bridge.mjs            start it (node works too)
//   bun bridge/ai-bridge.mjs --rotate   start it with a new secret: every connected browser is disconnected
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createBridge, loadToken, ORIGIN, PORT } from './core.mjs';

const token = loadToken(join(homedir(), '.flisk-ai-bridge'), process.argv.includes('--rotate'));
createBridge({ token })
  .on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use by another program. Close it and run this again.` : `The bridge could not start: ${String(e.message).replace(/[\r\n]+/g, " ")}`);
    process.exit(1);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`The AI bridge is running. Keep this window open.\n\nFirst time in a browser? Open this link in Chrome. It is secret, so do not share it:\n${ORIGIN}/ai-login#pair=${token}\n`));
