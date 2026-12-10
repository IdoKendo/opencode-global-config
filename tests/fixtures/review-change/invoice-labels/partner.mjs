export async function readPartnerLabels(client, id) {
  const invoice = await client.getInvoice(id);
  return invoice.labels.slice();
}
