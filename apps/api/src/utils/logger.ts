import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  base: { service: 'krikbuzz-api' },
  redact: ['req.headers.authorization', 'password', 'passwordHash', 'JWT_SECRET', 'GROQ_API_KEY'],
});
