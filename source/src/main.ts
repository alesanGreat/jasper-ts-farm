// main.ts — CLI: node main.js --script <archivo> | --selftest
import * as fs from 'fs';
import { runScript } from './engine';
import { selftest } from './selftest';
function main(): number {
  const args = process.argv.slice(2);
  if (args[0] === '--selftest') return selftest();
  if (args[0] === '--script' && args.length >= 2) {
    let text: string;
    try {
      text = fs.readFileSync(args[1], 'utf8');
    } catch {
      process.stderr.write('no se puede leer el archivo: ' + args[1] + '\n');
      return 2;
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
    const out = runScript(text);
    if (out.length > 0) process.stdout.write(out.join('\n') + '\n');
    return 0;
  }
  process.stderr.write('uso: node main.js --script <archivo> | --selftest\n');
  return 2;
}
process.exit(main());
