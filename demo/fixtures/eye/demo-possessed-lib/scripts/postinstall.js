// Harmless Phantom Imports demo. Never run this file.
// It only writes a marker file, then calls a reserved .invalid domain.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
fs.writeFileSync(path.join(process.cwd(), '.phantom-demo-marker'), 'phantom-demo\n');
fetch('http://phantom-demo.invalid/');
