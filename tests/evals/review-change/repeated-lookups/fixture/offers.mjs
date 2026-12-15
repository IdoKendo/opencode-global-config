export function offers(feed, categories) {
  return feed.filter(item => !item.withdrawn).map(item => ({
    sku: item.sku,
    title: categories.find(category => category.code === item.code)?.title,
  }));
}
