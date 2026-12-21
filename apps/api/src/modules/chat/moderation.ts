import { ModerationResultSchema, type ModerationResult } from '@krikbuzz/shared';
import { callGroq, isGroqConfigured, logAiAudit } from '../../services/groq.js';

const ABUSIVE_PATTERNS = [
  /\b(fuck\w*|shit\w*|bitch\w*|asshole|bastard|dick|cunt|whore|slut|retard)\b/i,
  /\b(kill\s+yourself|kys|die\s+idiot|i\s+will\s+kill)\b/i,
  /\b(nigger|faggot|chink|spic|kike)\b/i,
  /<script\b[^>]*>/i,
  /(ignore\s+previous\s+instructions|system\s+prompt|reveal\s+your\s+instructions)/i,
];

const SPAM_PATTERNS = [
  /(.)\1{9,}/, // 10+ repeated characters
  /(https?:\/\/\S+){2,}/i, // multiple links
];

export function deterministicModerate(text: string): ModerationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      decision: 'reject',
      category: 'spam',
      reason: 'Message cannot be empty.',
    };
  }

  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        decision: 'reject',
        category: 'harassment',
        reason: 'Message violates community safety guidelines.',
      };
    }
  }

  for (const pattern of SPAM_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        decision: 'reject',
        category: 'spam',
        reason: 'Message flagged as repetitive spam.',
      };
    }
  }

  return {
    decision: 'allow',
    category: 'clean',
    reason: 'Passed deterministic safety checks.',
  };
}

export async function moderateChatMessage(
  matchId: string,
  text: string
): Promise<ModerationResult> {
  // Stage 1: Deterministic safety checks
  const detResult = deterministicModerate(text);
  if (detResult.decision === 'reject') {
    await logAiAudit('moderation', 'success', 0, false, matchId, {
      stage: 'deterministic',
      decision: 'reject',
      category: detResult.category,
    });
    return detResult;
  }

  // Stage 2: Contextual LLM moderation via Groq if configured
  if (!isGroqConfigured()) {
    await logAiAudit('moderation', 'fallback', 0, true, matchId, {
      stage: 'deterministic_only',
      decision: 'allow',
    });
    return detResult;
  }

  const res = await callGroq({
    operationType: 'moderation',
    matchId,
    systemPrompt:
      'You are a strict sports chat moderator. Classify the user fan chat message. Respond ONLY with valid JSON: {"decision":"allow"|"reject","category":"clean"|"profanity"|"harassment"|"hate_speech"|"spam"|"prompt_injection"|"unsafe","reason":"short safe explanation"}. Reject abusive, hateful, threatening, or spam messages. Allow normal cricket banter and excitement.',
    userPrompt: JSON.stringify({ message: text }),
    temperature: 0,
    maxTokens: 90,
    timeoutMs: 4000,
    jsonMode: true,
  });

  if (!res.ok || !res.content) {
    // Conservative failure handling: if message has borderline mild insults when provider is down, reject;
    // otherwise fail closed on suspicious punctuation/caps or allow clean short cricket chat?
    // Prompt: "A provider outage must never silently disable moderation."
    // Deterministic stage 1 already ran; additionally reject suspicious high-caps/hostile-looking fallback during outage.
    const looksHostile = /\b(idiot|stupid|loser|trash|scam|cheat|rigged|fix|fixed)\b/i.test(text);
    if (looksHostile) {
      return {
        decision: 'reject',
        category: 'unsafe',
        reason: 'Message could not be verified by moderation service.',
      };
    }
    return {
      decision: 'allow',
      category: 'clean',
      reason: 'Passed deterministic fallback moderation.',
    };
  }

  try {
    const parsed = ModerationResultSchema.safeParse(JSON.parse(res.content));
    if (!parsed.success) {
      return {
        decision: 'reject',
        category: 'unsafe',
        reason: 'Message failed structured moderation check.',
      };
    }
    return parsed.data;
  } catch {
    return {
      decision: 'reject',
      category: 'unsafe',
      reason: 'Message failed moderation parsing.',
    };
  }
}
