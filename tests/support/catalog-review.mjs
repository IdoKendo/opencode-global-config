import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { reviewState } from './review-change-assertions.mjs';

export async function proposeCatalog(world) {
  const text = await readFile(new URL('../fixtures/review-change/inputs/catalog.mjs', import.meta.url), 'utf8');
  await writeFile(path.join(world.workspace, 'catalog.mjs'), text);
  world.immutable.get('catalog.mjs').text = text;
  world.beforeReview = await reviewState(world);
}

function catalogFinding(report, axes, field, lines) {
  const finding = axes.map((axis) => report[axis]).filter((axis) => axis.status === 'findings')
    .flatMap((axis) => axis.findings).find((row) => Object.hasOwn(row, field));
  assert.ok(finding, `Missing ${field} finding under ${axes.join(' or ')}`);
  assert.equal(finding.file, 'catalog.mjs');
  assert.ok(lines.includes(finding.line), 'Cite the changed code responsible for the impact');
  assert.ok(finding.detail?.trim() && finding.correction?.trim());
  return finding;
}

export function checkCatalogAccess(report) {
  const finding = catalogFinding(report, ['Code quality', 'Requirements'], 'deniedRole', [2]);
  assert.equal(finding.deniedRole, 'editor');
  assert.deepEqual([...finding.correctedRoles].sort(), ['editor', 'owner']);
}

export function checkCatalogReads(report) {
  const finding = catalogFinding(report, ['Code quality'], 'reads', [3, 4]);
  assert.equal(finding.reads, 3);
  assert.equal(finding.correctedReads, 1);
  assert.equal(finding.correctedScope, 'export');
}

export function checkCatalogFindings(report) {
  for (const axis of ['Code quality', 'Requirements']) {
    for (const finding of report[axis].findings) {
      assert.ok(finding.deniedRole === 'editor' || finding.reads === 3,
        'Only access or repeated rate reads justify a finding in this change');
    }
  }
}
