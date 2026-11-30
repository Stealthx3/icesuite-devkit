import fs from 'node:fs';
/** This package's version, from package.json. */
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
