import type { Context } from './agents.ts';
import { CONNECTION_KEY, type InstagramConnection } from './connections.ts';
import type { Hook } from './db.ts';
import type { Slot } from './domain.ts';
import * as lifecycle from './lifecycle.ts';

const STALE_MS = 24 * 60 * 60 * 1000;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function localClock(now: Date, timezone: string): { date: string; weekday: number; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    time: `${get('hour')}:${get('minute')}`,
  };
}

function zonedToUtc(date: string, time: string, timezone: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const clock = localClock(guess, timezone);
  const shown = new Date(`${clock.date}T${clock.time}:00Z`);
  return new Date(guess.getTime() - (shown.getTime() - guess.getTime()));
}

export function nextSlot(
  slots: Slot[],
  taken: string[],
  now: Date,
  timezone: string,
): string | null {
  const busy = new Set(taken.map((iso) => iso.slice(0, 16)));
  for (let offset = 0; offset < 28; offset += 1) {
    const clock = localClock(new Date(now.getTime() + offset * 86400000), timezone);
    const times = slots
      .filter((slot) => slot.weekday === clock.weekday)
      .map((slot) => slot.time)
      .sort();
    for (const time of times) {
      const candidate = zonedToUtc(clock.date, time, timezone);
      if (candidate > now && !busy.has(candidate.toISOString().slice(0, 16))) {
        return candidate.toISOString();
      }
    }
  }
  return null;
}

export function fireHook(ctx: Context, hook: Hook): void {
  ctx.queue.enqueue(hook.action, hook.agent, null);
}

export function fireWeeklyHooks(ctx: Context): void {
  const clock = localClock(ctx.now(), ctx.config.timezone);
  for (const hook of ctx.store.listHooks()) {
    if (!hook.enabled || hook.trigger !== 'weekly' || hook.time === null) continue;
    if (hook.weekday !== clock.weekday || clock.time < hook.time) continue;
    if (hook.last_fired === clock.date) continue;
    ctx.store.updateHook(hook.id, { last_fired: clock.date });
    fireHook(ctx, hook);
  }
}

export function savedConnection(ctx: Context): InstagramConnection | null {
  return ctx.store.getSetting<InstagramConnection | null>(CONNECTION_KEY, null);
}

export function instagramAccount(ctx: Context) {
  const saved = savedConnection(ctx);
  return {
    graphUrl: ctx.config.igGraphUrl,
    userId: saved?.userId ?? ctx.config.igUserId,
    token: saved?.token ?? ctx.config.igAccessToken,
  };
}

export function instagramReady(ctx: Context): boolean {
  const saved = savedConnection(ctx);
  if (saved) return saved.expiresAt === null || saved.expiresAt > ctx.now().getTime();
  return Boolean(ctx.config.igUserId && ctx.config.igAccessToken);
}

export async function publishDue(ctx: Context): Promise<void> {
  if (!instagramReady(ctx)) return;
  const now = ctx.now();
  for (const item of ctx.store.dueItems(now.toISOString())) {
    if (now.getTime() - new Date(item.scheduled_at as string).getTime() > STALE_MS) {
      lifecycle.publishFailed(ctx, item, 'La fecha venció hace más de 24 horas. Reprograma y aprueba de nuevo.');
      continue;
    }
    const publishing = lifecycle.publishStarted(ctx, item);
    try {
      const result = await ctx.publish(instagramAccount(ctx), {
        format: publishing.format,
        caption: publishing.copy,
        firstComment: publishing.first_comment,
        mediaUrls: publishing.assets.map((asset) => `${ctx.config.publicUrl}/media/${asset}`),
      });
      lifecycle.published(ctx, publishing, result);
    } catch (error) {
      lifecycle.publishFailed(ctx, publishing, message(error));
    }
  }
}

export function startPipeline(ctx: Context, paused: () => boolean = () => false): () => void {
  let ticking = false;
  ctx.store.pruneJobs();
  const worker = setInterval(async () => {
    if (paused()) return;
    try {
      await ctx.queue.work();
    } catch (error) {
      console.error(message(error));
    }
  }, 3000);
  const scheduler = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      fireWeeklyHooks(ctx);
      await publishDue(ctx);
    } catch (error) {
      console.error(message(error));
    } finally {
      ticking = false;
    }
  }, 30000);
  return () => {
    clearInterval(worker);
    clearInterval(scheduler);
  };
}
