import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Ask's tool loop (studio-ask/chat.ts) with Claude stood in: the lookup cap
 * holds however many Claude asks for, the last round may not ask for more,
 * and a refusal reaches the owner as a plain message.
 */

const fx = vi.hoisted(() => ({
  replies: [] as { content: unknown[]; stop_reason: string }[],
  requests: [] as Record<string, unknown>[],
  lookups: [] as string[],
}));

vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {}
  class Anthropic {
    static APIError = APIError;
    static RateLimitError = class extends APIError {};
    static AuthenticationError = class extends APIError {};
    static APIConnectionError = class extends APIError {};
    static APIUserAbortError = class extends APIError {};
    beta = {
      messages: {
        stream: (req: Record<string, unknown>) => {
          /* The loop appends to the same array later: keep what this request carried. */
          fx.requests.push({ ...req, messages: [...(req.messages as unknown[])] });
          const reply = fx.replies.shift()!;
          const handlers: ((t: string) => void)[] = [];
          return {
            on: (_e: string, h: (t: string) => void) => handlers.push(h),
            finalMessage: async () => {
              for (const b of reply.content as { type: string; text?: string }[]) if (b.type === 'text') handlers.forEach((h) => h(b.text!));
              return reply;
            },
          };
        },
      },
    };
  }
  return { default: Anthropic };
});

vi.mock('@/modules/studio-ask/tools', () => ({
  runLookup: vi.fn(async (_ctx: unknown, name: string) => {
    fx.lookups.push(name);
    return { ok: name };
  }),
}));

import { askClaude, type AskEvent } from '@/modules/studio-ask/chat';
import { ASK_MAX_LOOKUPS, ASK_MODEL } from '@/modules/studio-ask/rules';

const ctx = { member: { id: 'm', studioId: 's', userId: 'u', role: 'OWNER' as const, status: 'ACTIVE' as const }, now: new Date('2026-12-12T06:00:00Z') };
const use = (i: number) => ({ type: 'tool_use', id: `t${i}`, name: 'calls', input: { range: 'today' } });

beforeEach(() => {
  fx.replies = [];
  fx.requests = [];
  fx.lookups = [];
});

describe('askClaude', () => {
  it('runs lookups up to the cap, refuses the rest, then makes Claude answer', async () => {
    fx.replies = [
      { content: [{ type: 'text', text: 'Checking.' }, ...Array.from({ length: 10 }, (_, i) => use(i))], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: '42 calls today.' }], stop_reason: 'end_turn' },
    ];
    const events: AskEvent[] = [];
    await askClaude(ctx, 'Hauspire', '2026-12-12', [{ role: 'user', text: 'calls today?' }], (e) => events.push(e));

    expect(fx.lookups).toHaveLength(ASK_MAX_LOOKUPS);
    expect(fx.requests).toHaveLength(2);
    expect(fx.requests[0]).toMatchObject({ model: ASK_MODEL, tool_choice: { type: 'auto' }, thinking: { type: 'adaptive' } });
    /* Past the cap: the next round may not ask for more. */
    expect(fx.requests[1]).toMatchObject({ tool_choice: { type: 'none' } });
    const results = (fx.requests[1]!.messages as { role: string; content: unknown }[]).at(-1)!.content as { is_error?: boolean }[];
    expect(results).toHaveLength(10);
    expect(results.filter((r) => r.is_error)).toHaveLength(10 - ASK_MAX_LOOKUPS);
    expect(events.filter((e) => e.type === 'lookup')).toHaveLength(ASK_MAX_LOOKUPS);
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('')).toBe('Checking.\n\n42 calls today.');
  });

  it('sends the conversation as plain turns, with the studio and date in the prompt', async () => {
    fx.replies = [{ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }];
    await askClaude(ctx, 'Hauspire', '2026-12-12', [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }, { role: 'user', text: 'c' }], () => {});
    expect(fx.requests[0]!.messages).toEqual([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]);
    expect(String(fx.requests[0]!.system)).toMatch(/Hauspire[\s\S]*2026-12-12/);
  });

  it('a refusal reaches the owner as a message, and nothing is looked up', async () => {
    fx.replies = [{ content: [], stop_reason: 'refusal' }];
    const events: AskEvent[] = [];
    await askClaude(ctx, 'Hauspire', '2026-12-12', [{ role: 'user', text: 'x' }], (e) => events.push(e));
    expect(events).toEqual([{ type: 'error', message: expect.stringMatching(/would not answer/) }]);
    expect(fx.lookups).toEqual([]);
  });
});
