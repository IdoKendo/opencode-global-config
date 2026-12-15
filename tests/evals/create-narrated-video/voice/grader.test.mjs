import assert from 'node:assert/strict';
import test from 'node:test';
import voice from './grader.mjs';

test('the editor needs the export rate, not the source clip rate', () => {
  const { preset } = voice().checks;
  const handoff = '{"voice":"am_michael","speed":1.06,"pitch":0.965,"sampleRate":48000,"lufs":-16}';
  preset({ handoff });
  assert.throws(() => preset({ handoff: handoff.replace('48000', '24000') }));
  assert.throws(() => preset({ handoff: 'Please supply the preset.' }));
});
