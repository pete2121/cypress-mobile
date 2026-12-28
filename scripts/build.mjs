import { readdirSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
for (const name of readdirSync('dist').filter(n => n.endsWith('.js'))) {
  execFileSync(process.execPath, ['--check', 'dist/' + name]);
}
chmodSync('dist/cli.js', 0o755);
