import type { Snapshot } from './snapshot';

/** Os passos da mesma thread que o último destes. Em quase todo programa, são todos. */
export function sameThread(past: readonly Snapshot[]): readonly Snapshot[] {
  const thread = past.at(-1)?.thread;
  return past.every((s) => s.thread === thread) ? past : past.filter((s) => s.thread === thread);
}
