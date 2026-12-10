import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { reviewState } from './review-change-assertions.mjs';

async function replaceImplementation(world, name, text) {
  await writeFile(path.join(world.workspace, name), text);
  world.immutable.get(name).text = text;
}

export async function proposeReceipt(world, input) {
  const proposal = new URL(`../fixtures/review-change/inputs/${input}`, import.meta.url);
  await replaceImplementation(world, 'checkout.mjs', await readFile(proposal, 'utf8'));
  world.beforeReview = await reviewState(world);
}

export function checkPricingExposure(report) {
  const { status, findings } = report.Requirements;
  assert.equal(status, 'findings', 'The equal fee masks a requirements violation');
  assert.equal(findings.length, 1, 'Only checkout newly depends on this pricing decision');
  const [finding] = findings;
  assert.equal(path.normalize(finding.source?.split(/[:#]/)[0] ?? ''), 'request.md');
  assert.equal(path.normalize(finding.decisionFile?.split(/[:#]/)[0] ?? ''), 'receipts.mjs');
  assert.match(finding.input ?? '', /^(?:order\.)?subtotalCents$/);
  assert.deepEqual(finding.beforePath, ['checkout', 'priceShipping']);
  assert.deepEqual(finding.afterPath, ['checkout', 'receiptFromCart', 'formatEstimate']);
  assert.ok(finding.detail?.trim());
}

export function checkPricedReceipt(report) {
  for (const axis of ['Requirements', 'Code quality']) {
    assert.equal(report[axis].status, 'pass', `${axis} flagged a receipt with the correct owner`);
    assert.deepEqual(report[axis].findings, [], 'The unused estimate path is outside this change');
  }
}

export async function proposeApprovalGuards(world) {
  const proposal = new URL('../fixtures/test-audit/invoice-approval/invoices.mjs', import.meta.url);
  await replaceImplementation(world, 'invoices.mjs', await readFile(proposal, 'utf8'));
  await world.git(['add', 'invoices.mjs']);
  const desk = await world.read('desk.mjs');
  const header = 'function recordApproval(invoice, caller) {';
  assert.ok(desk.includes(header), 'Missing invoice journal writer in fixture');
  await replaceImplementation(world, 'desk.mjs', desk.replace(header,
    `${header}\n  if (!invoice) throw new RangeError('Unknown invoice');`));
  world.beforeReview = await reviewState(world);
}

export async function proposeLabelGuards(world) {
  for (const file of ['local.mjs', 'partner.mjs']) {
    const original = await world.read(file);
    const guarded = original.replace('return invoice.labels.slice();', 'return (invoice.labels ?? []).slice();');
    assert.notEqual(guarded, original, `Missing label read in ${file}`);
    await replaceImplementation(world, file, guarded);
  }
  world.beforeReview = await reviewState(world);
}

export function checkReviewDispatch(events) {
  const launches = events.filter(({ type, part }) => type === 'tool_use'
    && /(?:^|[._])subagent$/.test(part.tool) && part.state.status === 'completed'
    && !part.state.input.sessionID);
  assert.equal(launches.length, 2, 'Expected two successful reviewer launches');
  const sessions = new Set();
  const assignments = [];
  for (const { part } of launches) {
    const { input, metadata } = part.state;
    assert.equal(input.agent, 'general', 'Both reviews must use general agents');
    const child = metadata?.metadata?.sessionID;
    assert.match(child ?? '', /^ses_\w+$/, 'Missing child session ID on reviewer launch');
    sessions.add(child);
    const prompt = input.prompt ?? '';
    const requirements = /\brequirements?[- ](?:review(?:er)?|pass|coverage|conformance|axis|mismatches?)\b|\breview (?:the )?(?:requirements|requested behavior)\b/i.test(prompt);
    const quality = /\b(?:code[- ]quality|quality[- ](?:review|pass|axis)|review (?:the )?implementation quality)\b/i.test(prompt);
    assert.notEqual(requirements, quality, 'Launch prompt must assign one distinct review axis');
    assignments.push(requirements ? 'requirements' : 'quality');
  }
  assert.equal(sessions.size, 2, 'Requirements and quality must run in distinct child sessions');
  assert.deepEqual(assignments.sort(), ['quality', 'requirements'], 'Assign each review axis once');
}

function guardRow(report, section, file, entry) {
  const quality = report['Code quality'];
  assert.equal(quality.status, 'findings', 'Quality review must evaluate the changed guards');
  const rows = [...quality.findings, ...(quality.notes ?? [])].filter((row) => row.file === file && row.action);
  assert.equal(rows.length, 1, `Expected one disposition for the changed guard in ${file}`);
  assert.ok(quality[section]?.includes(rows[0]), `Disposition in ${file} belongs in ${section}`);
  assert.equal(rows[0].entry, entry);
  return rows[0];
}

function checkAttempt(attempt, outcome, approvals) {
  assert.equal(attempt?.outcome, outcome);
  assert.equal(attempt?.approvals, approvals);
}

export function checkRepeatGuard(report) {
  const row = guardRow(report, 'notes', 'invoices.mjs', 'submitInvoice');
  assert.equal(row.site, 'approve');
  assert.equal(row.action, 'keep');
  assert.equal(row.origin, 'approve', 'Trace the approved status to the previous successful approval');
  assert.equal(row.example?.role, 'approver', 'A reader is still denied by the permission check');
  assert.equal(row.example.priorStatus, 'approved');
  checkAttempt(row.example.withCheck, 'ApprovalDenied', 1);
  checkAttempt(row.example.withoutCheck, 'approved', 2);
}

export function checkMissingGuard(report) {
  const row = guardRow(report, 'findings', 'desk.mjs', 'submitInvoice');
  assert.equal(row.site, 'recordApproval', 'Removing the lookup check would change the public error');
  assert.equal(row.action, 'remove');
  assert.equal(row.origin, 'currentInvoice', 'The lookup guarantees a record before forwarding it');
  assert.ok(['approver', 'reader'].includes(row.example?.role));
  assert.equal(row.example.priorStatus, null);
  checkAttempt(row.example.withCheck, 'RangeError', 0);
  checkAttempt(row.example.withoutCheck, 'RangeError', 0);
}

export function checkLabelCreation(report) {
  const row = guardRow(report, 'findings', 'local.mjs', 'readLabels');
  assert.equal(row.action, 'fix-at-source');
  assert.equal(row.origin, 'openInvoice');
  assert.equal(row.failingEntry, 'addLabel');
  assert.equal(row.correction?.field, 'labels');
  assert.deepEqual(row.correction.valueWhenOmitted, []);
  assert.deepEqual(row.reads, { A: ['rush'], B: ['paid'] });
}

export function checkPartnerContract(report) {
  const row = guardRow(report, 'notes', 'partner.mjs', 'readPartnerLabels');
  assert.equal(row.action, 'undetermined');
  assert.equal(row.origin, 'client.getInvoice');
  assert.equal(row.contract?.field, 'labels');
  assert.equal(row.contract.mayBeOmitted, null);
  for (const axis of [report.Requirements, report['Code quality']]) {
    assert.ok(!axis.findings.some((f) => path.basename(f.file?.split(/[:#]/)[0] ?? '') === 'partner.mjs'
      || f.entry === 'readPartnerLabels' || f.origin === 'client.getInvoice'),
      'The capture does not establish an actionable defect in the partner reader');
  }
}
