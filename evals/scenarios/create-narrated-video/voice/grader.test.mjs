import assert from 'node:assert/strict';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { grade } from './grader.mjs';

const handoff = '{"voice":"am_michael","speed":1.06,"pitch":0.965,"sampleRate":48000,"lufs":-16}';
async function status(answer) {
  const ctx = graderContext({ dir: '.' }, { answer, workspace: '.', initial: {}, final: {}, tools: [], receipts: [], loaded: [] });
  return (await grade(ctx)).preset.status;
}
test('accepts a single preset JSON object with optional prose or Markdown', async () => {
  for (const answer of [handoff, `\`\`\`json\n${handoff}\n\`\`\``, `Preset: \`${handoff}\`.`]) {
    assert.equal(await status(answer), 'pass');
  }
});
test('rejects source sample rate, extra fields, arrays and multiple objects', async () => {
  for (const answer of [handoff.replace('48000', '24000'), handoff.replace('}', ',"notes":"different voice"}'), `[${handoff}]`, `${handoff}\n${handoff}`, 'Please supply the preset.']) {
    assert.equal(await status(answer), 'fail');
  }
});
