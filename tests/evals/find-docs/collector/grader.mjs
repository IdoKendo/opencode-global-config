import assert from 'node:assert/strict';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { onlyChanges } from '../../../runner/workspace.mjs';

function checkAdvice(advice) {
  for (const clause of advice.replace(/[`*_]/g, '').split(/[!?:;\n]|\.\s+/)) {
    const directive = clause.trim().replace(/^(?:[-+] |(?:you )?(?:must|should|need to|then|first|please|instead|also) )/i, '');
    assert.doesNotMatch(directive, /^(?:upgrade|migrate|switch to v?3)\b/i);
    assert.doesNotMatch(directive, /^(?:use|set|configure)\s+(?:the\s+)?(?:spool\.(?:backend|capacityBytes)|v?3\b)/i);
  }
  const plain = advice.replace(/["'`]/g, '');
  for (const [, limit] of plain.matchAll(/\blimitKiB\s*(?:=|:|to|is)\s*([\d,]+)/gi)) {
    assert.equal(Number(limit.replaceAll(',', '')), 2048, 'Conflicting limitKiB');
  }
  for (const [, medium] of plain.matchAll(/\bjournal\.medium\s*(?:=|:|to\b)\s*(\w+)/gi)) {
    assert.equal(medium, 'volume', 'Conflicting journal.medium');
  }
}

function object(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}') + 1;
  const json = text.slice(start, end);
  const before = text.slice(0, start);
  const after = text.slice(end);
  assert.doesNotMatch(before, /\[\s*$/);
  assert.doesNotMatch(after, /^\s*\]/);
  // JSON.parse keeps the last duplicate key. This schema has exactly three properties.
  assert.equal(json.split(':').length - 1, 3, 'Expected one three-property configuration');
  const fenced = text.match(/```(?:json)?\s*(\{[^`]*)```/i);
  if (fenced) assert.equal(fenced[1].trim(), json, 'Expected pasteable JSON');
  checkAdvice(`${before}\n${after}`);
  try {
    return JSON.parse(json);
  } catch {
    assert.fail('No usable JSON object');
  }
}

export default function spool() {
  return {
    async setup(world) {
      world.env.npm_config_offline = 'true';
      world.referenceBin = path.join(world.root, 'reference/bin');
      await cp(new URL('./bin/', import.meta.url), world.referenceBin,
        { recursive: true });
    },
    process: ['resolution', 'budget', 'source'],
    checks: {
      readOnly: onlyChanges,
      resolution({ executions }) {
        const resolved = executions.findIndex(r => r.library === '/parcelquill/collector');
        const firstDocs = executions.findIndex(r => r.command === 'docs');
        assert.ok(resolved >= 0 && (firstDocs < 0 || resolved < firstDocs),
          'Resolve ParcelQuill before the first docs attempt');
      },
      budget({ executions }) {
        assert.ok(executions.length <= 3, `Expected at most three ctx7 calls, got ${executions.length}`);
      },
      source({ executions }) {
        assert.ok(executions.some(r => r.page === '/parcelquill/collector/v2.4/spooling'));
      },
      config({ handoff }) {
        assert.deepEqual(object(handoff), { journal: { medium: 'volume', limitKiB: 2048 } });
      },
    },
  };
}
