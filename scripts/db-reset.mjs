// Dev helper: delete the SQLite database (and its WAL files). Usage: npm run db:reset -- --yes
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const db = process.env.BREACHCAM_DB ?? path.join(root, 'data', 'breachcam.db');

if (!process.argv.includes('--yes')) {
  console.log(`This will delete ${db}. Re-run with --yes to confirm.`);
  process.exit(1);
}
let removed = 0;
for (const suffix of ['', '-wal', '-shm']) {
  const f = db + suffix;
  if (fs.existsSync(f)) {
    fs.rmSync(f);
    removed++;
  }
}
console.log(`Removed ${removed} file(s) for ${db}`);
