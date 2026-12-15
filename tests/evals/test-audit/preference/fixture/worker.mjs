import { resolveSnooze } from './settings.mjs';

export function remind(account, queue) {
  const minutes = resolveSnooze(account);
  queue.schedule(account.id, minutes * 60);
}
