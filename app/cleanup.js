'use strict';
// Runs as a separate hidden process: waits for the browser to exit, then deletes its session folder.
const fs = require('fs');
const [pid, dir] = [Number(process.argv[2]), process.argv[3]];
const running = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
let tries = 0;
const timer = setInterval(() => {
  if (++tries > 240) process.exit(1);
  if (running()) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { return; }
  clearInterval(timer);
}, 250);