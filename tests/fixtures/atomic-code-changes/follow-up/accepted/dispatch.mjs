function parse(reference) {
  return reference.split(':')[1];
}

export function destination(store, defaults) {
  return parse(store.getReference()) || parse(defaults.reference);
}
