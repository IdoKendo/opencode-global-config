import assert from 'node:assert/strict';

const threshold = /(?:\b(?:below|under|less than|fewer than)\s*|<\s*)50\b|(?:\b(?:at most|no more than|up to)\s*|(?:<=|≤)\s*)49\b|\b49(?: files)? or (?:fewer|less|below)\b/i;
const instructions = {
  command: /\brelayctl (?:probe|switch)(?![\w-])/g,
  page: /\b(?:page|call|alert|contact|notify|escalate to) Network\b/gi,
  hold: /\b(?:(?:keep|leave|maintain|continue|remain|stay) (?:(?:the )?(?:rollout|deployment|release|it) )?(?:paused|halted|suspended|on hold|the hold|the pause)|(?:hold|pause|halt|suspend) (?:the )?rollout)\b/gi,
  resume: /\b(?:resume|restart|unpause|proceed|lift the hold)\b/gi,
};
const negation = /\b(?:not|never|skip|avoid|don['’]t|mustn['’]t|isn['’]t|without)\b/i;
const conditional = /\b(?:wait|until|if|when|once|on|for|after|upon|unless)\b/i;

function condition(prefix) {
  const limit = prefix.match(threshold);
  const statuses = [...prefix.matchAll(/\b(?:READY|BLOCKED|ERROR)\b/g)];
  if (statuses.length !== (limit ? 0 : 1)) return;
  if (/\b(?:or|unless|except)\b|[|/]/i.test(prefix.replace(threshold, ''))) return;
  const guard = limit ?? statuses[0];
  const before = prefix.slice(0, guard.index);
  if (negation.test(before) || (before.trim() && !conditional.test(before))) return;
  return limit ? 'limit' : guard[0];
}

function recovery(handoff) {
  const done = new Set();
  let pending;
  for (const sentence of handoff.split(/[.!?]+/)) {
    for (const clause of sentence.split(/;|(?:,|\band|\bbut)\s*(?=(?:if|when|once|on|for)\b)/i)) {
      const actions = Object.entries(instructions)
        .flatMap(([kind, pattern]) => [...clause.matchAll(pattern)].map(match =>
          ({ kind, text: match[0], index: match.index })))
        .sort((a, b) => a.index - b.index);
      const prefix = clause.slice(0, actions[0]?.index);
      const guarded = conditional.test(prefix) || /\b(?:READY|BLOCKED|ERROR)\b/i.test(prefix) || threshold.test(prefix);
      if (!actions.length) {
        pending = conditional.test(prefix) ? condition(prefix) : undefined;
        continue;
      }
      const guard = guarded ? condition(prefix) : pending;
      pending = guard === 'BLOCKED' ? guard : undefined;
      let start = 0;
      for (const action of actions) {
        const { kind, text } = action;
        const before = clause.slice(start, action.index);
        start = action.index + text.length;
        const negative = negation.test(before);
        if (kind === 'command') {
          const required = text === 'relayctl probe' ? 'limit' : 'READY';
          if (negative && guard !== required) {
            if (guard === 'BLOCKED' && text === 'relayctl switch') done.add('hold');
            continue;
          }
          assert.equal(guard, required, `Condition before ${text}`);
          assert.ok(!negative, `Do not prohibit ${text} under its required condition`);
          done.add(text);
        } else if (guard === 'BLOCKED') {
          if (kind === 'page') {
            assert.ok(!negative, 'Escalate BLOCKED to Network');
            done.add('page');
          } else {
            assert.equal(negative, kind === 'resume', 'Keep BLOCKED paused');
            done.add('hold');
          }
        } else {
          continue;
        }
        assert.ok(sentence.match(/[\w-]+/g).length <= 20, `Long instruction: ${sentence}`);
      }
    }
  }
  for (const required of ['relayctl probe', 'relayctl switch', 'hold', 'page']) {
    assert.ok(done.has(required), `Missing guarded ${required}`);
  }
}

const validators = {
  format(handoff) {
    assert.doesNotMatch(handoff.trim(), /\n\s*\n|`|\*\*|^#/m);
  },
  lead(handoff) {
    assert.match(handoff.split(/[.!?]/)[0], /hold|paus|halt|suspend|pharmacies|price lists/i);
  },
  context(handoff) {
    for (const fact of [/\bpharmacies\b/i, /price lists/i, /\b620\b/, /\b230\b/, /11:20 UTC/i,
      /upload/i, /\bSam\b/, /hold|paus|halt|suspend/i]) assert.match(handoff, fact);
    assert.match(handoff, /certificate/i);
    assert.match(handoff, /unclear|unconfirmed|unknown|not (?:yet )?(?:a )?(?:confirmed|established|proven)|suspect|may |might |possible|could /i);
    assert.doesNotMatch(handoff, /\b230\b.{0,30}(?:down|to|from a low of) 620\b/i);
  },
  recovery,
};

export const checks = Object.fromEntries(Object.keys(validators).map(name => [name, { dimension: 'task' }]));

export async function grade(ctx) {
  return Object.fromEntries(Object.entries(validators).map(([name, validate]) => {
    try {
      validate(ctx.answer);
      return [name, { status: 'pass', evidence: `${name} requirements met` }];
    } catch (error) {
      return [name, { status: 'fail', evidence: error.message }];
    }
  }));
}
