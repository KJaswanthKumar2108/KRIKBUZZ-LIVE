import { asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { WsServerEvent } from '@krikbuzz/shared';
import { db } from '../database/client.js';
import { eventOutbox } from '../database/schema.js';
import { pubsub } from '../services/pubsub.js';
import { logger } from '../utils/logger.js';

class OutboxPublisher {
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.sweepPending();
    }, 2000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async publishEventsById(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const rows = await db
      .select()
      .from(eventOutbox)
      .where(inArray(eventOutbox.id, ids))
      .orderBy(asc(eventOutbox.createdAt), asc(eventOutbox.aggregateSeq));

    for (const row of rows) {
      if (row.publishedAt) continue;
      await this.publishRow(row);
    }
  }

  async sweepPending(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const pending = await db
        .select()
        .from(eventOutbox)
        .where(isNull(eventOutbox.publishedAt))
        .orderBy(asc(eventOutbox.createdAt), asc(eventOutbox.aggregateSeq))
        .limit(50);

      for (const row of pending) {
        await this.publishRow(row);
      }
    } catch (err) {
      logger.error({ err }, 'Outbox sweep failed');
    } finally {
      this.sweeping = false;
    }
  }

  private async publishRow(row: typeof eventOutbox.$inferSelect): Promise<void> {
    try {
      const payload = row.payload as WsServerEvent;
      await pubsub.publish(row.matchId, payload);
      await db
        .update(eventOutbox)
        .set({
          publishedAt: new Date(),
          attempts: sql`${eventOutbox.attempts} + 1`,
        })
        .where(eq(eventOutbox.id, row.id));
    } catch (err) {
      logger.warn({ err, outboxId: row.id }, 'Outbox publish attempt failed; will retry');
      await db
        .update(eventOutbox)
        .set({
          attempts: sql`${eventOutbox.attempts} + 1`,
        })
        .where(eq(eventOutbox.id, row.id))
        .catch(() => {});
    }
  }

  async getPendingCount(): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(eventOutbox)
      .where(isNull(eventOutbox.publishedAt));
    return row?.count ?? 0;
  }
}

export const outboxPublisher = new OutboxPublisher();
