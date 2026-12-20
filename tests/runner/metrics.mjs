export function reliability(tasks, rows, k) {
  const initial = rows.filter(row => row.arm === 'full' && row.attempt <= k);
  const groups = Map.groupBy(initial, row => row.id);
  if (!tasks.length || groups.size !== tasks.length) return null;
  let passAtK = 0, passAllK = 0, passed = 0;
  for (const { id } of tasks) {
    const runs = groups.get(id);
    if (runs?.length !== k || new Set(runs.map(row => row.attempt)).size !== k
      || new Set(runs.map(row => row.fixtureHash)).size !== 1
      || runs.some(row => !Number.isInteger(row.attempt) || row.attempt < 1
        || !['pass', 'fail'].includes(row.status))) return null;
    const successes = runs.filter(row => row.status === 'pass').length;
    if (successes) passAtK++;
    if (successes === k) passAllK++;
    passed += successes;
  }
  return { k, cases: tasks.length, passAtK, passAllK, passed, attempts: initial.length };
}

export function reliabilityLine(result) {
  if (!result) return 'Configured reliability unavailable: incomplete or invalid initial attempts.';
  const { k, cases, passAtK, passAllK, passed, attempts } = result;
  return `Configured (first ${k}): pass@${k} ${passAtK}/${cases} · pass^${k} ${passAllK}/${cases}`
    + ` · Attempts ${passed}/${attempts} (${(100 * passed / attempts).toFixed(1)}%)`;
}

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
