import { and, eq } from 'drizzle-orm';
import type { ExtraType, WicketType, WsCommentaryEvent } from '@krikbuzz/shared';
import { db } from '../database/client.js';
import { balls, commentary } from '../database/schema.js';
import { callGroq, isGroqConfigured, logAiAudit } from '../services/groq.js';
import { pubsub } from '../services/pubsub.js';
import { logger } from '../utils/logger.js';

export interface CommentaryTask {
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayer: string | null;
}

const MAX_QUEUE_SIZE = 50;
const CONCURRENCY = 2;

export function buildFallbackCommentary(task: CommentaryTask): string {
  const { batter, bowler, runsBat, extras, extraType, isWicket, wicketType, seq } = task;
  const pick = (options: string[]) => options[seq % options.length];

  if (isWicket) {
    if (wicketType === 'bowled') {
      return pick([
        `Clean bowled! ${bowler} crashes through ${batter}'s defence!`,
        `Timber! ${bowler} rattles the stumps and ${batter} has to walk back.`,
      ]);
    }
    if (wicketType === 'caught') {
      return pick([
        `Out! ${batter} mistimes the lofted shot and is caught off ${bowler}!`,
        `Taken! ${bowler} gets the breakthrough as ${batter} finds the fielder.`,
      ]);
    }
    if (wicketType === 'lbw') {
      return `Trapped in front! ${bowler} strikes ${batter} on the pads and the finger goes up.`;
    }
    if (wicketType === 'stumped') {
      return `Quick glovework! ${batter} is stumped down the track off ${bowler}.`;
    }
    return `Run out! Direct hit and ${batter} is short of the crease!`;
  }

  if (extraType === 'wide') {
    return `${bowler} drifts down the leg side, called a wide (${extras} extra${extras > 1 ? 's' : ''}).`;
  }
  if (extraType === 'no_ball') {
    return `No-ball from ${bowler}! ${runsBat > 0 ? `${batter} punishes it for ${runsBat} runs.` : 'Free hit coming up.'}`;
  }
  if (extraType === 'bye' || extraType === 'leg_bye') {
    return `${extras} ${extraType === 'leg_bye' ? 'leg-bye' : 'bye'} taken as ${batter} and partner scamper through.`;
  }

  if (runsBat === 6) {
    return pick([
      `MAXIMUM! ${batter} launches ${bowler} high and handsome over the ropes for six!`,
      `Into the stands! ${batter} smokes ${bowler} cleanly for a huge six.`,
    ]);
  }
  if (runsBat === 4) {
    return pick([
      `FOUR! ${batter} threads the gap with crisp timing off ${bowler}.`,
      `Cracking boundary! ${batter} leans into ${bowler} and sends it racing to the fence.`,
    ]);
  }
  if (runsBat === 3) {
    return `Good placement from ${batter}, they push hard and run three off ${bowler}.`;
  }
  if (runsBat === 2) {
    return `${batter} works ${bowler} into the deep and comes back comfortably for two.`;
  }
  if (runsBat === 1) {
    return `${batter} nudges ${bowler} into the gap for a brisk single.`;
  }
  return pick([
    `Dot ball. ${bowler} hits a tight length and ${batter} defends solidly.`,
    `No run. ${batter} leaves it alone outside off to ${bowler}.`,
  ]);
}

class CommentaryWorker {
  private queue: CommentaryTask[] = [];
  private activeCount = 0;
  private processedCount = 0;
  private fallbackCount = 0;
  private lastError: string | null = null;
  private running = true;

  enqueue(task: CommentaryTask): void {
    if (!this.running) return;
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      // Drop oldest pending item to keep queue bounded and feed unblocked
      this.queue.shift();
      logger.warn({ seq: task.seq }, 'Commentary queue full; dropped oldest pending task');
    }
    this.queue.push(task);
    this.pump();
  }

  private pump(): void {
    while (this.running && this.activeCount < CONCURRENCY && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeCount += 1;
      void this.processTask(task).finally(() => {
        this.activeCount -= 1;
        this.pump();
      });
    }
  }

  private async processTask(task: CommentaryTask): Promise<void> {
    let text = '';
    let source: 'llm' | 'fallback' = 'fallback';

    if (isGroqConfigured()) {
      const systemPrompt =
        'You are a concise, lively T20 cricket commentator. Write exactly ONE short sentence (max 22 words) describing ONLY the provided delivery facts. Never invent career stats, match history, records, or unprovided context.';
      const userPrompt = JSON.stringify({
        seq: task.seq,
        over: `${task.overNumber}.${task.ballInOver}`,
        batter: task.batter,
        bowler: task.bowler,
        runsBat: task.runsBat,
        extras: task.extras,
        extraType: task.extraType,
        isLegal: task.isLegal,
        wicket: task.isWicket,
        wicketType: task.wicketType,
      });

      const res = await callGroq({
        operationType: 'commentary',
        matchId: task.matchId,
        systemPrompt,
        userPrompt,
        temperature: 0.6,
        maxTokens: 60,
        timeoutMs: 4500,
      });

      if (res.ok && res.content) {
        text = res.content.replace(/^["']|["']$/g, '').trim();
        source = 'llm';
      } else {
        this.lastError = res.error ?? 'LLM commentary failed';
        text = buildFallbackCommentary(task);
        source = 'fallback';
        this.fallbackCount += 1;
      }
    } else {
      text = buildFallbackCommentary(task);
      source = 'fallback';
      this.fallbackCount += 1;
      await logAiAudit('commentary', 'fallback', 0, true, task.matchId, {
        reason: 'groq_not_configured',
        seq: task.seq,
      });
    }

    try {
      await db
        .insert(commentary)
        .values({
          matchId: task.matchId,
          ballSeq: task.seq,
          text,
          source,
          status: 'completed',
        })
        .onConflictDoNothing();

      await db
        .update(balls)
        .set({ commentaryStatus: source === 'llm' ? 'completed' : 'fallback' })
        .where(and(eq(balls.matchId, task.matchId), eq(balls.seq, task.seq)));

      const event: WsCommentaryEvent = {
        type: 'commentary',
        seq: task.seq,
        matchId: task.matchId,
        text,
        source,
      };
      await pubsub.publish(task.matchId, event);
      this.processedCount += 1;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Failed to persist commentary';
      logger.error({ err, seq: task.seq }, 'Commentary persistence failed');
    }
  }

  getStats() {
    return {
      running: this.running,
      queueDepth: this.queue.length,
      maxQueueSize: MAX_QUEUE_SIZE,
      activeWorkers: this.activeCount,
      concurrency: CONCURRENCY,
      processedCount: this.processedCount,
      fallbackCount: this.fallbackCount,
      lastError: this.lastError,
      groqConfigured: isGroqConfigured(),
    };
  }

  stop(): void {
    this.running = false;
    this.queue = [];
  }
}

export const commentaryWorker = new CommentaryWorker();
