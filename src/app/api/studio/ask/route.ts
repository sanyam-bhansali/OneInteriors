import { prisma } from '@/lib/prisma';
import { hasAnthropic } from '@/lib/env';
import { currentMember } from '@/modules/studio/access';
import { opening, reply } from '@/modules/project/site-http';
import { istDay } from '@/modules/project/working-days';
import { consume } from '@/modules/rate-limit/store';
import { askClaude, failureMessage, type AskEvent } from '@/modules/studio-ask/chat';
import { ASK_DAILY_LIMIT, mayAsk, readConversation } from '@/modules/studio-ask/rules';

/**
 * POST /api/studio/ask — { messages: [{ role, text }] } → the answer, streamed
 * as one JSON event a line (`text`, `lookup`, `error`, `done`). The owner only
 * (studio-ask/rules.ts `mayAsk`); at most ASK_DAILY_LIMIT questions a studio
 * in any 24 hours. Read only: nothing is saved, not even the chat.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const DAY_MS = 24 * 60 * 60 * 1000;

export async function POST(req: Request) {
  const open = await opening(req);
  if (!open.ok) return open.response;
  const member = await currentMember();
  if (!mayAsk(member) || !member) return reply({ ok: false, error: 'Ask is for the studio owner.' }, 403);
  if (!hasAnthropic()) return reply({ ok: false, error: 'Ask is off: no Claude key is set (ANTHROPIC_API_KEY).' }, 503);
  const turns = readConversation((open.body as { messages?: unknown }).messages);
  if (!turns) return reply({ ok: false, error: 'Type a question first.' }, 400);

  const verdict = await consume(`ask:${member.studioId}`, { max: ASK_DAILY_LIMIT, windowMs: DAY_MS });
  if (!verdict.allowed) return reply({ ok: false, error: `That is ${ASK_DAILY_LIMIT} questions in the last 24 hours, the daily limit. Try again later.` }, 429);

  const studio = await prisma.studio.findUnique({ where: { id: member.studioId }, select: { tradeName: true } });
  const now = new Date();
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const emit = (e: AskEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          closed = true; /* the owner closed the page */
        }
      };
      try {
        await askClaude({ member, now }, studio?.tradeName ?? 'the studio', istDay(now), turns, emit, req.signal);
      } catch (error) {
        console.error('[ask] failed', error instanceof Error ? `${error.name}: ${error.message}` : error);
        emit({ type: 'error', message: failureMessage(error) });
      }
      emit({ type: 'done' });
      if (!closed) controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}
