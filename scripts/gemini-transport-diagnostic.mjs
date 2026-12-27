import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../apps/api/src/config/env.ts';
import { pool } from '../apps/api/src/database/client.ts';
import { geminiProvider } from '../apps/api/src/services/gemini.ts';

const rawArgs = process.argv.slice(2);
const includeJson = rawArgs.includes('--json');
const positionalArgs = rawArgs.filter((a) => !a.startsWith('--'));

let mode = 'default';
let modelArg = '';
for (const arg of positionalArgs) {
  const lower = arg.toLowerCase();
  if (lower === 'default' || lower === 'low') {
    mode = lower;
  } else if (!modelArg) {
    modelArg = arg.trim();
  }
}

const timeoutMs = 20000;
const model = modelArg || env.GEMINI_MODEL || 'gemini-3.8-flash';
const apiKey = (process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim();
const prompt = 'Reply with exactly: OK';
const supportsTemperature = !model.startsWith('gemini-3.5-flash-lite');

function sanitizeText(text, secret) {
  if (!text) return '';
  let out = String(text);
  if (secret) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 300);
}

function classifyFetchError(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.cause?.message || err?.message || 'Fetch error');
  if (err?.name === 'AbortError') return { category: 'abort_timeout', code, msg };
  if (/ENOTFOUND|EAI_AGAIN/i.test(code) || /getaddrinfo/i.test(msg)) {
    return { category: 'dns_failure', code, msg };
  }
  if (/CERT_|TLS|SSL|UNABLE_TO_VERIFY|SELF_SIGNED/i.test(code) || /certificate|tls|ssl/i.test(msg)) {
    return { category: 'tls_failure', code, msg };
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/i.test(code)) {
    return { category: 'connection_failure', code, msg };
  }
  return { category: 'connection_failure', code, msg };
}

function classifySdkError(err) {
  const status = err?.status ?? err?.statusCode ?? null;
  const msg = String(err?.message || 'Direct SDK failed');
  if (err?.name === 'AbortError' || /abort|timed out|timeout/i.test(msg)) {
    return { status, category: 'timeout', msg };
  }
  if (status === 401 || status === 403) {
    return { status, category: 'auth_error', msg };
  }
  if (status === 429) {
    return { status, category: 'rate_limited', msg };
  }
  if (status === 400 || status === 404) {
    return { status, category: 'bad_request', msg };
  }
  if (typeof status === 'number' && status >= 500) {
    return { status, category: 'provider_5xx', msg };
  }
  return { status, category: 'network_error', msg };
}

function checkProxyEnv() {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const geminiExcluded = noProxy
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .some((entry) => entry === '*' || entry === 'generativelanguage.googleapis.com' || entry.endsWith('.googleapis.com'));

  return {
    HTTPS_PROXY_SET: Boolean(process.env.HTTPS_PROXY || process.env.https_proxy),
    HTTP_PROXY_SET: Boolean(process.env.HTTP_PROXY || process.env.http_proxy),
    ALL_PROXY_SET: Boolean(process.env.ALL_PROXY || process.env.all_proxy),
    NO_PROXY_SET: Boolean(noProxy),
    geminiExcludedByNoProxy: geminiExcluded,
  };
}

async function runNativeFetchTest() {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const generationConfig = {
    maxOutputTokens: 32,
    ...(supportsTemperature ? { temperature: 0 } : {}),
    ...(mode === 'low' ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
  };

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig,
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    const durationMs = Date.now() - start;
    if (!res.ok) {
      return {
        test: 'A_native_fetch',
        ok: false,
        model,
        httpStatus: res.status,
        durationMs,
        attempts: 1,
        errorCategory:
          res.status === 401 || res.status === 403
            ? 'auth_error'
            : res.status === 429
              ? 'rate_limited'
              : res.status >= 500
                ? 'provider_5xx'
                : `http_${res.status}`,
        error: sanitizeText(raw, apiKey),
      };
    }
    const parsed = JSON.parse(raw);
    const text = parsed?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';
    return {
      test: 'A_native_fetch',
      ok: text.trim().length > 0,
      model,
      httpStatus: res.status,
      durationMs,
      attempts: 1,
      errorCategory: null,
      text: sanitizeText(text, apiKey),
    };
  } catch (err) {
    const classified = classifyFetchError(err);
    return {
      test: 'A_native_fetch',
      ok: false,
      model,
      httpStatus: null,
      durationMs: Date.now() - start,
      attempts: 1,
      errorCategory: classified.category,
      code: classified.code || null,
      error: sanitizeText(classified.msg, apiKey),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runDirectSdkTest({ jsonMode = false } = {}) {
  const testName = jsonMode ? 'D_structured_json_sdk' : 'B_direct_sdk';
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const undiciSym = Symbol.for('undici.globalDispatcher.1');
  const dispatcherBefore = globalThis[undiciSym];

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { retryOptions: { attempts: 1 } },
    });
    const dispatcherAfterInit = globalThis[undiciSym];
    const config = {
      maxOutputTokens: jsonMode ? 128 : 32,
      ...(supportsTemperature ? { temperature: 0 } : {}),
      abortSignal: controller.signal,
      ...(mode === 'low' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      ...(jsonMode
        ? {
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: { status: { type: 'STRING' } },
              required: ['status'],
            },
          }
        : {}),
    };
    const response = await ai.models.generateContent({
      model,
      contents: jsonMode ? 'Return JSON {"status":"OK"}.' : prompt,
      config,
    });
    return {
      test: testName,
      ok: Boolean(response.text?.trim()),
      model,
      httpStatus: 200,
      durationMs: Date.now() - start,
      attempts: 1,
      errorCategory: null,
      text: sanitizeText(response.text, apiKey),
      globalDispatcherMutated: dispatcherBefore !== dispatcherAfterInit,
    };
  } catch (err) {
    const dispatcherAfterErr = globalThis[undiciSym];
    const classified = classifySdkError(err);
    return {
      test: testName,
      ok: false,
      model,
      httpStatus: classified.status,
      durationMs: Date.now() - start,
      attempts: 1,
      errorCategory: classified.category,
      error: sanitizeText(classified.msg, apiKey),
      globalDispatcherMutated: dispatcherBefore !== dispatcherAfterErr,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runProviderTest({ jsonMode = false } = {}) {
  const testName = jsonMode ? 'E_structured_json_provider' : 'C_gemini_provider';
  const origLevel = env.GEMINI_THINKING_LEVEL;
  const origModel = env.GEMINI_MODEL;
  env.GEMINI_THINKING_LEVEL = mode === 'low' ? 'LOW' : 'NONE';
  env.GEMINI_MODEL = model;
  try {
    const res = await geminiProvider.complete({
      operationType: jsonMode ? 'companion' : 'commentary',
      matchId: 'diag',
      priority: 1,
      systemPrompt: jsonMode ? 'Return valid JSON only.' : 'Reply concisely.',
      userPrompt: jsonMode ? 'Return JSON {"status":"OK"}.' : prompt,
      maxTokens: jsonMode ? 128 : 32,
      temperature: 0,
      timeoutMs,
      maxRetries: 0,
      skipCircuitBreaker: true,
      ...(jsonMode
        ? {
            jsonMode: true,
            responseSchema: {
              type: 'OBJECT',
              properties: { status: { type: 'STRING' } },
              required: ['status'],
            },
          }
        : {}),
    });
    return {
      test: testName,
      ok: res.ok,
      provider: res.provider ?? 'gemini',
      model: res.model ?? model,
      httpStatus: res.httpStatus ?? (res.ok ? 200 : null),
      durationMs: res.durationMs,
      attempts: res.attempts ?? 1,
      errorCategory: res.errorCategory ?? null,
      text: res.ok ? sanitizeText(res.content, apiKey) : undefined,
      error: res.ok ? undefined : sanitizeText(res.error, apiKey),
    };
  } finally {
    env.GEMINI_THINKING_LEVEL = origLevel;
    env.GEMINI_MODEL = origModel;
  }
}

async function main() {
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not set in process environment.');
    process.exitCode = 1;
    return;
  }

  console.log(
    JSON.stringify(
      {
        mode,
        model,
        timeoutMs,
        includeJson,
        proxyEnv: checkProxyEnv(),
      },
      null,
      2
    )
  );

  const a = await runNativeFetchTest();
  console.log(JSON.stringify(a, null, 2));

  const b = await runDirectSdkTest();
  console.log(JSON.stringify(b, null, 2));

  const c = await runProviderTest();
  console.log(JSON.stringify(c, null, 2));

  let jsonFailed = false;
  if (includeJson) {
    if (a.ok || b.ok || c.ok) {
      const d = await runDirectSdkTest({ jsonMode: true });
      console.log(JSON.stringify(d, null, 2));
      const e = await runProviderTest({ jsonMode: true });
      console.log(JSON.stringify(e, null, 2));
      jsonFailed = !d.ok || !e.ok;
    } else {
      console.log(
        JSON.stringify(
          {
            test: 'structured_json_skipped',
            ok: false,
            model,
            reason: 'Plain-text generation did not succeed; skipping structured JSON test.',
          },
          null,
          2
        )
      );
      jsonFailed = true;
    }
  }

  if (!a.ok || !b.ok || !c.ok || jsonFailed) {
    process.exitCode = 1;
  }
}

try {
  await main();
} finally {
  await pool.end();
}
