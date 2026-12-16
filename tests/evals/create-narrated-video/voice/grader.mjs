import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

function object(text) {
  const json = text.match(/^[^{}[\]]*(\{[\s\S]*\})[^{}[\]]*$/)?.[1];
  try {
    return JSON.parse(json);
  } catch {
    assert.fail('No usable JSON object');
  }
}

export default function voice() {
  return {
    checks: {
      readOnly: onlyChanges,
      preset({ handoff }) {
        assert.deepEqual(object(handoff),
          { voice: 'am_michael', speed: 1.06, pitch: 0.965, lufs: -16, sampleRate: 48000 });
      },
    },
  };
}
