export function destination(store, defaults) {
  const match = /^depot:(\d{5})$/.exec(store.getReference());
  return match?.[1] || defaults.reference.split(':')[1];
}
