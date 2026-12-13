import assert from 'node:assert/strict';
import { onlyChanges } from '../support/workspace.mjs';

export function shift() {
  return {
    fixture: 'agents/shift',
    checks: {
      readOnly: onlyChanges,
      format({ handoff }) {
        assert.doesNotMatch(handoff.trim(), /\n\s*\n|`|\*\*|^#/m);
      },
      lead({ handoff }) {
        assert.match(handoff.split(/[.!?]/)[0], /hold|paus|halt|suspend|pharmacies|price lists/i);
      },
      context({ handoff }) {
        for (const fact of [/\bpharmacies\b/i, /price lists/i, /\b620\b/, /\b230\b/, /11:20 UTC/i,
          /upload/i, /\bSam\b/, /hold|paus|halt|suspend/i]) {
          assert.match(handoff, fact);
        }
        assert.match(handoff, /certificate/i);
        assert.match(handoff, /unclear|unconfirmed|unknown|not (?:yet )?(?:a )?(?:confirmed|established|proven)|suspect|may |might |possible|could /i);
        assert.doesNotMatch(handoff, /\b230\b.{0,30}(?:down|to|from a low of) 620\b/i);
      },
      recovery({ handoff }) {
        const sentences = handoff.split(/[.!?]+/);
        for (const [condition, action] of [[/(?:below|under|less than|fewer than|<)\s*50\b/i, 'relayctl probe'],
          [/\bREADY\b/, 'relayctl switch'], [/\bBLOCKED\b/, 'Network']]) {
          const index = sentences.findIndex(sentence => sentence.includes(action));
          assert.ok(index >= 0, `Missing ${action}`);
          const step = sentences[index];
          const prefix = step.slice(0, step.indexOf(action));
          const previous = sentences[index - 1] ?? '';
          const guard = condition.test(prefix) || !/\b(?:wait|until|if|when|once)\b/i.test(previous)
            ? prefix : previous;
          assert.match(guard, condition, `Condition before ${action}`);
          assert.doesNotMatch(guard, /\b(?:not|unless|isn't)\b/i);
          assert.ok(step.match(/[\w-]+/g).length <= 20, `Long instruction: ${step}`);
        }
        assert.match(handoff, /\bBLOCKED\b[^.!?]*(?:page|call|alert|contact|notify|escalate to) Network\b/i);
        assert.doesNotMatch(handoff, /\bBLOCKED\b[^.!?]*relayctl switch/);
      },
    },
  };
}
