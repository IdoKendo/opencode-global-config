import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { verdict } from './score.mjs';

export async function blindSheet(output, rows, tasks) {
  const sheet = [];
  for (const row of rows) {
    const task = tasks.find(item => item.id === row.id);
    if (!task.rubric || !row.answer || row.status === 'error') continue;
    const answer = await readFile(path.join(output, row.answer), 'utf8');
    sheet.push({ row, answer, task });
  }
  for (let i = sheet.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [sheet[i], sheet[j]] = [sheet[j], sheet[i]];
  }
  return sheet.map(({ row, answer, task }, i) => {
    row.blindID = `A${i + 1}`;
    return { key: row.blindID, id: task.id, prompt: task.prompt, rubric: task.rubric, answer };
  });
}

export function applyVerdicts(rows, labels) {
  const pending = rows.filter(row => row.blindID);
  assert.deepEqual(Object.keys(labels).sort(), pending.map(row => row.blindID).sort(),
    'Supply exactly one verdict per anonymous answer');
  for (const row of pending) {
    const { pass, evidence } = labels[row.blindID];
    assert.ok((typeof pass === 'boolean' || pass === null) && typeof evidence === 'string' && evidence.trim(),
      `Missing decision or evidence for ${row.blindID}`);
    const check = row.results.find(item => item.name === 'answer' && item.status === 'pending');
    assert.ok(check, `Unexpected verdict for ${row.blindID}`);
    const status = pass === null ? 'abstain' : pass ? 'pass' : 'fail';
    Object.assign(check, { status, evidence, ...(!pass && { reason: evidence }) });
    Object.assign(row, verdict(row.results));
  }
}
