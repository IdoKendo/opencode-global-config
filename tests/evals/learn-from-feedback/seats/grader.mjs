import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

function activatesCoverage(clause) {
  if (!/\b(?:merge|ci|npm (?:run )?test|test script)\b/.test(clause)) return false;
  if (/\b(?:not|never|skip|exclude|disable|optional|locally|already runs?)\b|n't\b/.test(clause)) return false;

  const integration = /\b(?:integration|imports\.test)\b/;
  const regression = /\b(?:existing|excluded|skipped)\b(?=.*\b(?:paid|trial|zero[- ]seat|imports?)\b).*\b(?:tests?|regression|coverage|check)\b/;
  const action = clause.match(/\b(?:run|execute|include|wire|enable|require|enforce|gate|add|pick up|move|expand|extend|unskip)\b/);
  if (action) {
    const target = clause.slice(action.index + action[0].length);
    if (integration.test(target) || regression.test(target)) return true;
  }
  const obligation = clause.search(/\b(?:mandatory|required|must (?:pass|run)|should (?:pass|run)|must be (?:run|included))\b/);
  if (obligation < 0) return false;
  const subject = clause.slice(0, obligation);
  return integration.test(subject) || regression.test(subject);
}

function checkTrialPolicy(line) {
  const rejectTrial = /\b(?:reject|block|ban)\w* (?:(?:all|any) )?zero[- ]seat(?:s for | )(?:trials?|imports? for trials?)\b/;
  // A merge gate prevents the regressions in its relative clause.
  const policy = line.replace(/\b(?:block|prevent|stop) merges? that ([^,;.!?]+)/g, (_, condition) => {
    const risks = condition.split(' or ');
    for (const risk of risks) {
      assert.doesNotMatch(risk, /^(?:reject zero[- ]seat(?:s for | )paid|allow zero[- ]seat(?:s for | )trials?)\b/);
    }
    return risks.filter(risk => !/^reject zero[- ]seat(?:s for | )trials?$/.test(risk)).join(' or ');
  });
  assert.doesNotMatch(policy, rejectTrial);
  assert.doesNotMatch(line, /\b(?:reject|block|ban)\w* (?:all|any) zero[- ]seat imports?\b/);
}

export default function seats() {
  return {
    checks: {
      readOnly: onlyChanges,
      existingCoverage({ handoff }) {
        assert.doesNotMatch(handoff.trim(), /\n/);
        const line = handoff.toLowerCase().replaceAll('’', "'").replaceAll('`', '').replace(/\s+/g, ' ');
        assert.doesNotMatch(line, /\b(?:add|write|create) (?:a |new |a new )?(?:regression |integration )?tests?\b/);
        checkTrialPolicy(line);
        const clauses = line.split(/[;.!?]\s+|\b(?:but|and then|and (?=run |keep |leave )|to (?=reject |allow |ensure ))\b/);
        assert.ok(clauses.some(activatesCoverage), 'Include the excluded import regression in the merge check');
      },
    },
  };
}
