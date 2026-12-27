import { runSingleGeminiSdkDiagnostic } from '../apps/api/src/services/gemini-connectivity-diagnostic.ts';

const arg = (process.argv[2] || 'default').toLowerCase();
const mode = arg === 'low' ? 'low' : 'default';
const timeoutMs = Number(process.env.GEMINI_DIAG_TIMEOUT_MS || 15000);

const result = await runSingleGeminiSdkDiagnostic(mode, timeoutMs);
console.log(JSON.stringify(result, null, 2));
if (!result.ok) {
  process.exitCode = 1;
}
