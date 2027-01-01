export const separator = '-';
export function slug(text) {
  return text.toLowerCase().replace(/\s+/g, separator);
}
