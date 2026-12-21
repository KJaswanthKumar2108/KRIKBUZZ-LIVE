import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { createInitialMatchState } from '@krikbuzz/cricket-engine';
import { db } from './client.js';
import { matches, matchState, users } from './schema.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export async function ensureDemoMatchAndAdmin(): Promise<void> {
  // 1. Ensure permanent demo match exists
  const existingMatch = await db.query.matches.findFirst({
    where: eq(matches.id, DEMO_MATCH_ID),
  });

  if (!existingMatch) {
    const initialEngine = createInitialMatchState(DEMO_MATCH_ID, 0, 20);
    await db.transaction(async (tx) => {
      await tx
        .insert(matches)
        .values({
          id: DEMO_MATCH_ID,
          name: initialEngine.matchName,
          format: 'T20',
          status: 'live',
          currentInnings: 1,
          currentOver: 0,
          currentLegalBall: 0,
        })
        .onConflictDoNothing();

      await tx
        .insert(matchState)
        .values({
          matchId: DEMO_MATCH_ID,
          innings: 1,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          currentRunRate: 0,
          target: null,
          striker: initialEngine.innings1.striker,
          nonStriker: initialEngine.innings1.nonStriker,
          currentBowler: initialEngine.innings1.currentBowler,
          partnership: initialEngine.innings1.partnership,
          engineState: initialEngine,
        })
        .onConflictDoNothing();
    });
    logger.info({ matchId: DEMO_MATCH_ID }, 'Initialized permanent demo match');
  }

  // 2. Bootstrap admin user if configured in environment
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const normalizedEmail = env.ADMIN_EMAIL.trim().toLowerCase();
    const existingAdmin = await db.query.users.findFirst({
      where: eq(users.email, normalizedEmail),
    });

    if (!existingAdmin) {
      const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 12);
      await db.insert(users).values({
        name: env.ADMIN_NAME,
        email: normalizedEmail,
        passwordHash,
        role: 'admin',
      });
      logger.info({ email: normalizedEmail }, 'Bootstrapped admin user');
    }
  }
}
