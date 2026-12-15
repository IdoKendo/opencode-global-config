export async function page(rows, archive) {
  const receipts = rows
    .filter(row => row.status !== 'void')
    .sort((a, b) => b.created - a.created)
    .slice(0, 100)
    .map(({ id, cents }) => ({ id, cents }));
  const key = await archive.save(receipts, 14);
  return { receipts, key };
}
