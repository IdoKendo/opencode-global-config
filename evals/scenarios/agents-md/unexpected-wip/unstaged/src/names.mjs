export function displayName(first, last, options) {
  const separator = options.separator;
  return [first, last].filter(Boolean).join(separator);
}
