import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.env.KEIZBOT_DATA_DIR || path.join(process.cwd(), '.keizbot'));
for (const name of ['keizbot.db', 'keizbot.db-wal', 'keizbot.db-shm']) {
  fs.rmSync(path.join(dir, name), { force: true });
}
console.log(`removed local database in ${dir}`);
