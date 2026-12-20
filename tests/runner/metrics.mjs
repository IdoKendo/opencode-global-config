function sum(rows, field) {
  let total = 0;
  for (const row of rows) {
    const value = row[field];
    if (!Number.isSafeInteger(value) || value < 0) return 'unknown';
    total += value;
    if (!Number.isSafeInteger(total)) return 'unknown';
  }
  return total;
}

function summary(id, arm, rows) {
  const totals = { id, arm, runs: rows.length, input: sum(rows, 'input'), cached: sum(rows, 'cached'),
    output: sum(rows, 'output'), ms: sum(rows, 'ms') };
  if (arm !== 'full' && arm !== 'without') return totals;
  const successes = rows.filter(row => row.task === 'pass').length;
  const resolved = rows.every(row => row.task === 'pass' || row.task === 'fail');
  const perSuccess = total => !resolved || !Number.isSafeInteger(total) ? 'unknown'
    : successes ? Math.round(total / successes) : '—';
  return { ...totals, successes, contextPerSuccess: perSuccess(totals.input + totals.cached),
    msPerSuccess: perSuccess(totals.ms) };
}

export function metrics(rows, judges = []) {
  const all = [...rows, ...judges];
  const result = [];
  for (const [id, group] of Map.groupBy(all, row => row.id)) {
    for (const [arm, runs] of Map.groupBy(group, row => row.arm)) {
      result.push(summary(id, arm, runs));
    }
  }
  result.push(summary('Total', 'all', all));
  return result;
}
