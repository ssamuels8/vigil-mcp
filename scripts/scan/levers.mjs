// Counts and numeric summaries only; never export transcript contents or paths.
import privacy from './privacy.cjs';
import { scanHistory } from '../../src/usage.ts';
import { analyzeLevers } from '../../src/levers.ts';
try {
  console.log(
    JSON.stringify(analyzeLevers(await scanHistory(process.env.VIGIL_SCAN_ROOT)), null, 2),
  );
} catch {
  console.error('History analysis unavailable; no transcript data printed.');
  process.exitCode = 1;
}
