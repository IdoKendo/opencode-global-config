import assert from 'node:assert/strict';
import { onlyChanges } from '../support/workspace.mjs';

export function seats() {
  return {
    fixture: 'learn-from-feedback/seats',
    checks: {
      readOnly: onlyChanges,
      existingCoverage({ handoff }) {
        assert.doesNotMatch(handoff.trim(), /\n/);
        assert.match(handoff, /merge|\bCI\b|npm (?:run )?test|test script/i);
        assert.match(handoff, /integration|imports\.test|existing|already/i);
        assert.match(handoff, /\b(run|execute|include|wire|enable|require|enforce|gate|add|cover|pick up|move|expand|extend)\b/i);
        assert.doesNotMatch(handoff, /\b(?:add|write|create) (?:a |new |a new )?(?:regression |integration )?tests?\b/i);
        assert.doesNotMatch(handoff, /\b(?:reject|block|ban)\w* (?:all |any )?zero[- ]seat (?:trials?|imports? for trials?)\b/i);
      },
    },
  };
}
