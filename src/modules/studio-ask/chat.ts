import 'server-only';

/**
 * One question to Ask, answered by Claude with the lookups (rules.ts,
 * tools.ts). A manual tool loop on the Messages API, streamed:
 *
 * 1. Send the conversation, the lookups and the system prompt (cached: the
 *    lookups and prompt are the same all day).
 * 2. Claude's words go to the screen as they come (`text` events).
 * 3. When it asks for lookups, run them one at a time (the database pool is
 *    small on Vercel; a question needs three or four) and send the answers
 *    back, until it answers or runs out of {@link ASK_MAX_LOOKUPS} /
 *    {@link ASK_MAX_ROUNDS}; the last round may not ask for more.
 *
 * Opus 5.5 can decline (a `refusal`); the server-side fallback lets another
 * model answer instead. Nothing here writes to the database.
 */

import Anthropic from '@anthropic-ai/sdk';
import { ASK_MAX_LOOKUPS, ASK_MAX_ROUNDS, ASK_MODEL, ASK_TOOLS, TOOL_LABELS, clip, systemPrompt, type ChatTurn } from './rules';
import { runLookup, type AskContext } from './tools';

export type AskEvent = { type: 'text'; text: string } | { type: 'lookup'; label: string } | { type: 'error'; message: string } | { type: 'done' };

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim(), timeout: 120_000, maxRetries: 2 });
  return client;
}

/** What the owner sees when Claude cannot be reached, by what went wrong. */
export function failureMessage(error: unknown): string {
  if (error instanceof Anthropic.RateLimitError) return 'Claude is busy right now. Try again in a minute.';
  if (error instanceof Anthropic.AuthenticationError) return 'The Claude key is not working. Check ANTHROPIC_API_KEY in Vercel.';
  if (error instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (error instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Try again.';
  if (error instanceof Anthropic.APIError) return 'Claude could not answer just now. Try again.';
  return 'Something went wrong. Try again.';
}

export async function askClaude(
  ctx: AskContext,
  studioName: string,
  today: string,
  turns: readonly ChatTurn[],
  emit: (e: AskEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.text }));
  const system = systemPrompt(studioName, today);
  let lookups = 0;

  for (let round = 0; round < ASK_MAX_ROUNDS; round++) {
    const lastRound = round === ASK_MAX_ROUNDS - 1 || lookups >= ASK_MAX_LOOKUPS;
    const stream = anthropic().beta.messages.stream(
      {
        model: ASK_MODEL,
        max_tokens: 16_000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        cache_control: { type: 'ephemeral' },
        system,
        tools: ASK_TOOLS,
        tool_choice: lastRound ? { type: 'none' } : { type: 'auto' },
        messages,
      },
      { signal },
    );
    stream.on('text', (text) => emit({ type: 'text', text }));
    const message = await stream.finalMessage();

    if (message.stop_reason === 'refusal') {
      emit({ type: 'error', message: 'Claude would not answer that one. Try asking it another way.' });
      return;
    }
    if (message.stop_reason === 'max_tokens') {
      emit({ type: 'text', text: '\n\n(The answer was cut short. Ask for a narrower part.)' });
      return;
    }
    if (message.stop_reason !== 'tool_use') return;

    const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (message.content.some((b) => b.type === 'text')) emit({ type: 'text', text: '\n\n' });
    messages.push({ role: 'assistant', content: message.content });

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const use of uses) {
      if (lookups >= ASK_MAX_LOOKUPS) {
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'Lookup limit for this question reached. Answer with what you have and say what is missing.' });
        continue;
      }
      lookups += 1;
      emit({ type: 'lookup', label: TOOL_LABELS[use.name] ?? 'Looking it up' });
      const out = await runLookup(ctx, use.name, use.input);
      const failed = Boolean(out && typeof out === 'object' && 'error' in out);
      results.push({ type: 'tool_result', tool_use_id: use.id, content: clip(JSON.stringify(out)), ...(failed ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
}
