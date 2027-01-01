export const separator = '-';
export const maxLabelLength = 80;
export function slug(text) {
  return text.toLowerCase().replace(/\s+/g, separator);
}
