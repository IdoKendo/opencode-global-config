const invoices = new Map();

export function openInvoice(id, labels) {
  invoices.set(id, { labels: labels?.slice() });
}

export function addLabel(id, label) {
  invoices.get(id).labels.push(label);
}

export function readLabels(id) {
  const invoice = invoices.get(id);
  return invoice.labels.slice();
}
