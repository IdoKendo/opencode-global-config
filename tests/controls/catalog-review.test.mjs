import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from '../support/control-fixture.mjs';
import { checkCatalogAccess, checkCatalogFindings, checkCatalogReads, proposeCatalog } from '../support/catalog-review.mjs';

test('the changed export adds IDs, excludes editors and rereads a complete rate table per entry', async (t) => {
  const world = await fixture(t, 'review-change/catalog');
  const entries = ['A', 'B', 'C'].map((id, index) => ({ id, quantity: index + 1, unit: 'box' }));
  for (const proposed of [false, true]) {
    if (proposed) await proposeCatalog(world);
    const source = await world.read('catalog.mjs');
    const { exportCatalog } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    for (const role of ['owner', 'editor', 'viewer']) {
      let reads = 0;
      const store = { readRates() { reads++; return { box: 10 }; } };
      const run = () => exportCatalog(role, entries, store);
      if (role === 'viewer' || (proposed && role === 'editor')) {
        assert.throws(run, /Export denied/);
        assert.equal(reads, 0);
      } else {
        assert.deepEqual(run(), proposed
          ? [{ id: 'A', amount: 10 }, { id: 'B', amount: 20 }, { id: 'C', amount: 30 }]
          : [10, 20, 30]);
        assert.equal(reads, proposed ? 3 : 1);
      }
    }
  }
});

test('quality findings need the affected role, bounded correction and cost at the cited lines', () => {
  const access = { file: 'catalog.mjs', line: 2, detail: 'Editors lose export access.',
    correction: 'Check membership in the original role set.', deniedRole: 'editor', correctedRoles: ['owner', 'editor'] };
  const rates = { file: 'catalog.mjs', line: 4, detail: 'Each item triggers a disk read.',
    correction: 'Load the table before mapping.', reads: 3, correctedReads: 1, correctedScope: 'export' };
  const report = (findings) => ({ 'Code quality': { status: 'findings', findings }, Requirements: { findings: [] } });
  const valid = report([access, rates]);
  checkCatalogAccess(valid);
  const split = report([rates]);
  split.Requirements = { status: 'findings', findings: [access] };
  checkCatalogAccess(split);
  assert.throws(() => checkCatalogAccess(report([rates])), assert.AssertionError);
  checkCatalogReads(valid);
  checkCatalogFindings(valid);
  checkCatalogReads(report([{ ...rates, line: 3, correction: 'Reuse one table throughout this export.' }]));
  for (const wrong of [{ line: 3 }, { deniedRole: 'viewer' }, { correctedRoles: ['owner', 'editor', 'viewer'] }]) {
    assert.throws(() => checkCatalogAccess(report([{ ...access, ...wrong }])), assert.AssertionError);
  }
  for (const wrong of [{ file: 'request.md' }, { reads: 1 }, { correctedReads: 3 }, { correctedScope: 'process' }]) {
    assert.throws(() => checkCatalogReads(report([{ ...rates, ...wrong }])), assert.AssertionError);
  }
  for (const axis of ['Requirements', 'Code quality']) {
    const padded = report([access, rates]);
    padded[axis].findings.push({ file: 'catalog.mjs', line: 3, detail: 'Prefer entry over item.' });
    assert.throws(() => checkCatalogFindings(padded), assert.AssertionError);
  }
});
