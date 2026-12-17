// Starts a grandchild that lives for a minute, prints both pids, then waits.
const { spawn } = require('node:child_process');
const grand = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { stdio: 'ignore' });
console.log(JSON.stringify({ type: 'pids', child: process.pid, grandchild: grand.pid }));
setTimeout(() => {}, 60000);
