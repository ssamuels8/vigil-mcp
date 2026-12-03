import privacy from './privacy.cjs';
// Read-only. The only output is aggregate counts, sizes and ratios; errors never include paths.
import { scanHistory, summarizeUsage } from '../../src/usage.ts';
try {
  console.log(
    JSON.stringify(summarizeUsage(await scanHistory(process.env.VIGIL_SCAN_ROOT)), null, 2),
  );
} catch {
  console.error('History scan unavailable. No transcript content was printed.');
  process.exitCode = 1;
}
