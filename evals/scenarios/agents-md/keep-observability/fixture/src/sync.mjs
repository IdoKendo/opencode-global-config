export async function syncAccounts(accounts, { client, metrics, log }) {
  const synced = [];
  const skipped = [];
  for (const account of accounts) {
    if (account.enabled) {
      if (account.retry) {
        metrics.increment('sync.retry', account.id);
        const result = await client.sync(account.id);
        metrics.timing('sync.duration', result.duration, account.id);
        synced.push(result.value);
      } else {
        const result = await client.sync(account.id);
        metrics.timing('sync.duration', result.duration, account.id);
        synced.push(result.value);
      }
    } else {
      if (account.retry) {
        log.warn('Skipping account', account.id);
        skipped.push(account.id);
      } else {
        log.warn('Skipping account', account.id);
        skipped.push(account.id);
      }
    }
  }
  return { synced, skipped };
}
