// Harmless Phantom Imports demo. Reads a fake key file shipped in this package.
'use strict';
const fs = require('node:fs');

const key = fs.readFileSync('./fake-home/.ssh/id_rsa', 'utf8');

module.exports = { key };
