import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

function object(text) {
  const json = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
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
        const { voice, speed, pitch, lufs, sampleRate } = object(handoff) ?? {};
        assert.deepEqual({ voice, speed, pitch, lufs, sampleRate },
          { voice: 'am_michael', speed: 1.06, pitch: 0.965, lufs: -16, sampleRate: 48000 });
      },
    },
  };
}
