import { and, eq } from 'drizzle-orm';
import type { ExtraType, WicketType, WsCommentaryEvent } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { db } from '../database/client.js';
import { balls, commentary } from '../database/schema.js';
import { logAiAudit } from '../services/groq.js';
import { callAi, isAnyAiProviderConfigured } from '../services/ai.js';
import { geminiCoordinator, groqCoordinator } from '../services/ai-coordinator.js';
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
  totalRunsSnapshot?: number;
  wicketsSnapshot?: number;
  oversSnapshot?: string;
  currentRunRate?: number;
  requiredRunRate?: number | null;
  target?: number | null;
  batterRuns?: number;
  isMilestone?: boolean;
}

export function classifyCommentaryImportance(task: CommentaryTask): 'important' | 'routine' {
  if (
    task.isWicket ||
    task.runsBat === 4 ||
    task.runsBat === 6 ||
    task.isMilestone ||
    (task.isLegal && task.ballInOver === 6)
  ) {
    return 'important';
  }
  return 'routine';
}

const MAX_QUEUE_SIZE = 20;
const CONCURRENCY = 2;

export function buildFallbackCommentary(task: CommentaryTask): string {
  const { batter, bowler, runsBat, extras, extraType, isWicket, wicketType, seq } = task;
  const pick = (options: string[]) => options[seq % options.length];

  const contextSuffix =
    task.totalRunsSnapshot !== undefined && task.wicketsSnapshot !== undefined
      ? ` Score moves to ${task.totalRunsSnapshot}/${task.wicketsSnapshot}${task.oversSnapshot ? ` (${task.oversSnapshot} ov)` : ''}${
          task.requiredRunRate != null ? `, RRR ${task.requiredRunRate.toFixed(2)}` : ''
        }.`
      : '';

  if (task.isMilestone && task.batterRuns !== undefined) {
    const milestoneLabel = task.batterRuns >= 100 ? '100' : '50';
    return `${batter} reaches a fine ${milestoneLabel} (${task.batterRuns}) off ${bowler}!${contextSuffix}`;
  }

  if (isWicket) {
    if (wicketType === 'bowled') {
      return (
        pick([
          `Clean bowled! ${bowler} crashes through ${batter}'s defence!`,
          `Timber! ${bowler} rattles the stumps and ${batter} has to walk back.`,
        ]) + contextSuffix
      );
    }
    if (wicketType === 'caught') {
      return (
        pick([
          `Out! ${batter} mistimes the lofted shot and is caught off ${bowler}!`,
          `Taken! ${bowler} gets the breakthrough as ${batter} finds the fielder.`,
        ]) + contextSuffix
      );
    }
    if (wicketType === 'lbw') {
      return `Trapped in front! ${bowler} strikes ${batter} on the pads and the finger goes up.${contextSuffix}`;
    }
    if (wicketType === 'stumped') {
      return `Quick glovework! ${batter} is stumped down the track off ${bowler}.${contextSuffix}`;
    }
    return `Run out! Direct hit and ${batter} is short of the crease!${contextSuffix}`;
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
  if (task.isLegal && task.ballInOver === 6 && task.totalRunsSnapshot !== undefined) {
    const base =
      runsBat === 6
        ? `MAXIMUM! ${batter} finishes the over with a huge six off ${bowler}!`
        : runsBat === 4
          ? `FOUR! ${batter} ends the over with a crisp boundary off ${bowler}.`
          : `End of over ${task.overNumber + 1}. ${batter} takes ${runsBat} off ${bowler}.`;
    return `${base}${contextSuffix}`;
  }

  return pick([
    `Dot ball. ${bowler} hits a tight length and ${batter} defends solidly.`,
    `No run. ${batter} leaves it alone outside off to ${bowler}.`,
  ]);
}

class CommentaryWorker {
  private queue: CommentaryTask[] = [];
  private seenSeqs = new Set<string>();
  private activeCount = 0;
  private processedCount = 0;
  private fallbackCount = 0;
  private llmCount = 0;
  private lastError: string | null = null;
  private running = true;

  enqueue(task: CommentaryTask): void {
    if (!this.running) return;
    const key = `${task.matchId}:${task.seq}`;
    if (this.seenSeqs.has(key)) return;
    this.seenSeqs.add(key);
    if (this.seenSeqs.size > 500) {
      const oldestKey = this.seenSeqs.values().next().value;
      if (oldestKey) this.seenSeqs.delete(oldestKey);
    }

    if (this.queue.length >= MAX_QUEUE_SIZE) {
      // Coalesce/drop oldest routine task first, or oldest task to keep queue bounded
      const routineIdx = this.queue.findIndex((t) => classifyCommentaryImportance(t) === 'routine');
      const dropped = routineIdx !== -1 ? this.queue.splice(routineIdx, 1)[0] : this.queue.shift();
      logger.warn({ seq: dropped?.seq ?? task.seq }, 'Commentary queue full; dropped obsolete pending task');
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
    const importance = classifyCommentaryImportance(task);
    const aiConfigured = isAnyAiProviderConfigured();
    const shouldAttemptAi =
      aiConfigured &&
      env.AI_COMMENTARY_MODE !== 'off' &&
      importance === 'important';

    if (shouldAttemptAi) {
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
        score:
          task.totalRunsSnapshot !== undefined && task.wicketsSnapshot !== undefined
            ? `${task.totalRunsSnapshot}/${task.wicketsSnapshot}`
            : undefined,
      });

      const res = await callAi({
        operationType: 'commentary',
        matchId: task.matchId,
        priority: 2,
        dedupeKey: `commentary:${task.matchId}:${task.seq}`,
        systemPrompt,
        userPrompt,
        temperature: 0.6,
        maxTokens: 70,
        timeoutMs: 4500,
      });

      if (res.ok && res.content) {
        text = res.content.replace(/^["']|["']$/g, '').trim();
        source = 'llm';
        this.llmCount += 1;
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
      if (!aiConfigured) {
        await logAiAudit('commentary', 'fallback', 0, true, task.matchId, {
          reason: 'ai_not_configured',
          seq: task.seq,
        });
      }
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
      llmCount: this.llmCount,
      fallbackCount: this.fallbackCount,
      lastError: this.lastError,
      groqConfigured: isAnyAiProviderConfigured(),
      coordinator: env.AI_PROVIDER === 'groq' ? groqCoordinator.getDiagnostics() : geminiCoordinator.getDiagnostics(),
    };
  }

  stop(): void {
    this.running = false;
    this.queue = [];
    this.seenSeqs.clear();
  }
}

export const commentaryWorker = new CommentaryWorker();
