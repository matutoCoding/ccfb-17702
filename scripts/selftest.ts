/** Node 命令行自检：npx tsx scripts/selftest.ts */
declare const process: { exit: (code: number) => void };
import { runSelfTest } from '../src/core/selftest.ts';

const { pass, results } = runSelfTest();
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`);
}
console.log(`\n${pass ? 'ALL PASSED' : 'HAS FAILURES'}: ${results.filter((r) => r.pass).length}/${results.length}`);
process.exit(pass ? 0 : 1);
