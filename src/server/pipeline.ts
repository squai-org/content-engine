import { tickWeekly } from './automations.ts';
import type { Context } from './context.ts';
import { localClock, type Slot } from './domain.ts';
import * as lifecycle from './lifecycle.ts';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export function startPipeline(ctx: Context, paused: () => boolean = () => false): () => void {
  let ticking = false;
  ctx.store.pruneJobs();
  lifecycle.recover(ctx);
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
      tickWeekly(ctx);
      await lifecycle.publishDue(ctx);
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
