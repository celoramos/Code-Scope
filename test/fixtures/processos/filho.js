const { spawnSync } = require('node:child_process');

if (process.argv[2] === 'filho') process.exit();
let total = 1;
spawnSync(process.execPath, [__filename, 'filho'], { stdio: 'inherit' });
total = total + 1;
console.log(total);
