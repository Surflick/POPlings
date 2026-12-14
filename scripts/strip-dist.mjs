// The big animation sheets are re-packed into assets/pack/, so the originals are left out of the published site.
import fs from 'node:fs';
const pack = JSON.parse(fs.readFileSync('dist/assets/pack/pack.json', 'utf8'));
let n = 0;
for (const key of Object.keys(pack)) { const f = `dist/assets/${key}`; if (fs.existsSync(f)) { fs.rmSync(f); n++; } }
console.log(`removed ${n} unpacked sheets`);
