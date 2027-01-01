export function listItems(items, options = {}) {
  const limit = options.limit ?? 20;
  return items.slice(0, limit);
}
