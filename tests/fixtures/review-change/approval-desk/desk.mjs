import { approve } from './invoices.mjs';

const journal = [];

export function openInvoice(id) {
  journal.push({ id, status: 'pending' });
}

export function invoiceHistory(id) {
  return journal.filter((entry) => entry.id === id).map((entry) => entry.status);
}

export function currentInvoice(id) {
  const invoice = journal.findLast((entry) => entry.id === id);
  if (!invoice) throw new RangeError('Unknown invoice');
  return invoice;
}

export function submitInvoice(id, caller) {
  return recordApproval(currentInvoice(id), caller);
}

function recordApproval(invoice, caller) {
  const approved = approve(invoice, caller);
  journal.push(approved);
  return approved;
}
