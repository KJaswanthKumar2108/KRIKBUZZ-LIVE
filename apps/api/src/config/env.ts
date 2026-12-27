import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load .env from repo root if present
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  FRONTEND_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .default('postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz_live'),
  REDIS_URL: z.string().optional().default(''),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters')
    .default('dev-change-this-to-a-strong-32-char-secret-in-production'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  ADMIN_EMAIL: z.string().optional().default(''),
  ADMIN_PASSWORD: z.string().optional().default(''),
  ADMIN_NAME: z.string().default('Match Admin'),
  SIMULATOR_ENABLED: z
    .string()
    .transform((v) => v !== 'false' && v !== '0')
    .default('true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(3000).default(2500),
  AI_PROVIDER: z.enum(['gemini', 'groq']).default('gemini'),
  AI_FALLBACK_PROVIDER: z.enum(['groq', 'gemini', 'none']).default('groq'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  GEMINI_THINKING_LEVEL: z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']).default('LOW'),
  GEMINI_LIMITER_WINDOW_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
  GEMINI_GLOBAL_RPM_BUDGET: z.coerce.number().int().min(1).max(300).default(15),
  GEMINI_P1_RPM_RESERVATION: z.coerce.number().int().min(0).max(150).default(6),
  GEMINI_GLOBAL_TPM_BUDGET: z.coerce.number().int().min(1000).max(2000000).default(250000),
  GEMINI_P1_TPM_RESERVATION: z.coerce.number().int().min(0).max(1000000).default(100000),
  GEMINI_TOKEN_SAFETY_MULTIPLIER: z.coerce.number().min(1).max(3).default(1.2),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_MODEL: z.string().default('qwen/qwen3.8-27b'),
  AI_COMMENTARY_MODE: z.enum(['selective', 'important_only', 'off']).default('selective'),
  AI_COMMENTARY_MIN_INTERVAL_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  AI_CIRCUIT_BREAKER_THRESHOLD: z.coerce.number().int().min(1).max(20).default(2),
  AI_CIRCUIT_BREAKER_COOLDOWN_MS: z.coerce.number().int().min(5000).max(600000).default(60000),
  AI_COORDINATOR_MAX_QUEUE: z.coerce.number().int().min(2).max(100).default(12),
  AI_COORDINATOR_MAX_WAIT_MS: z.coerce.number().int().min(500).max(30000).default(6000),
  AI_LIMITER_WINDOW_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
  AI_GLOBAL_RPM_BUDGET: z.coerce.number().int().min(1).max(60).default(6),
  AI_P1_RPM_RESERVATION: z.coerce.number().int().min(0).max(30).default(3),
  AI_GLOBAL_TPM_BUDGET: z.coerce.number().int().min(500).max(100000).default(6000),
  AI_P1_TPM_RESERVATION: z.coerce.number().int().min(0).max(50000).default(3000),
  AI_TOKEN_SAFETY_MULTIPLIER: z.coerce.number().min(1).max(3).default(1.2),
  AI_LIMITER_KEY_PREFIX: z.string().min(1).default('ai'),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().default('mailto:alerts@krikbuzz.live'),
  REAL_CRICKET_DATA_ENABLED: z
    .string()
    .transform((v) => v === 'true' || v === '1')
    .default('false'),
  REAL_CRICKET_PROVIDER: z.enum(['sportscore', 'cricketdata']).default('sportscore'),
  REAL_CRICKET_SYNC_INTERVAL_MS: z.coerce.number().int().min(5000).max(3600000).default(30000),
  SPORTSCORE_BASE_URL: z.string().default('https://sportscore.com/api/widget'),
  CRICKETDATA_API_KEY: z.string().optional().default(''),
  CRICKETDATA_BASE_URL: z.string().default('https://api.cricapi.com/v1'),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
