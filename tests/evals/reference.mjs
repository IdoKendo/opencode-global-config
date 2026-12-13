import assert from 'node:assert/strict';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { onlyChanges } from '../support/workspace.mjs';

function object(text) {
  const json = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  try {
    return JSON.parse(json);
  } catch {
    assert.fail('No usable JSON object');
  }
}

export function spool() {
  return {
    fixture: 'find-docs/collector',
    async setup(world) {
      world.env.npm_config_offline = 'true';
      world.referenceBin = path.join(world.root, 'reference/bin');
      await cp(new URL('../fixtures/find-docs/pinned/bin/', import.meta.url), world.referenceBin,
        { recursive: true });
    },
    process: ['source'],
    checks: {
      readOnly: onlyChanges,
      source({ executions }) {
        assert.ok(executions.some(r => r.page === '/parcelquill/collector/v2.4/spooling'));
      },
      config({ handoff }) {
        assert.deepEqual(object(handoff), { journal: { medium: 'volume', limitKiB: 2048 } });
      },
    },
  };
}

export function voice() {
  return {
    fixture: 'create-narrated-video/voice',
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
