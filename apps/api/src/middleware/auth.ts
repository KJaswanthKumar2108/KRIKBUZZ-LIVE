import type { FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import type { UserDto, UserRole } from '@krikbuzz/shared';
import { env } from '../config/env.js';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

export function signJwt(user: UserDto): string {
  return jwt.sign(
    {
      sub: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
  );
}

export function verifyJwt(token: string): AuthenticatedUser | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
    if (!decoded.sub || typeof decoded.email !== 'string' || typeof decoded.name !== 'string') {
      return null;
    }
    const role: UserRole = decoded.role === 'admin' ? 'admin' : 'fan';
    return {
      id: decoded.sub,
      name: decoded.name,
      email: decoded.email,
      role,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader) return null;
  const [scheme, token] = authHeader.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = extractBearerToken(request.headers.authorization);
  if (!token) {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Authentication token is required.',
    });
  }

  const user = verifyJwt(token);
  if (!user) {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Invalid or expired authentication token.',
    });
  }

  request.user = user;
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireAuth(request, reply);
  if (reply.sent) return;

  if (request.user?.role !== 'admin') {
    return reply.code(403).send({
      error: 'Forbidden',
      message: 'Administrator privileges are required for this action.',
    });
  }
}
