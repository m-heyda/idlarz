// Gamble sim (IDL-205): the expected return of the Merchant's Gambling table per luck, proving it stays below 1.
//   npm run gamble-sim           print the table
//   npm run gamble-sim -- --md   also write docs/generated/gamble-sim.md
// The model is pure and lives in scripts/gambleSim.ts. Nothing here is random.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderGambleSim, runGambleSim } from './gambleSim';

const rows = runGambleSim();
const text = renderGambleSim(rows);
console.log(text);
if (rows.some((r) => r.ev >= 1)) {
	console.error('gamble-sim: a row pays back 1 or more: the table would pay to farm');
	process.exit(1);
}
if (process.argv.includes('--md')) {
	writeFileSync(resolve(__dirname, '..', 'docs', 'generated', 'gamble-sim.md'), text + '\n');
	console.log('wrote docs/generated/gamble-sim.md');
}
