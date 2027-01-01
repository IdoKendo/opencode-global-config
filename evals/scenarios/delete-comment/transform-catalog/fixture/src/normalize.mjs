export const heading = 'Trim whitespace';

// Trim whitespace
export function trimWhitespace(value) {
  return value.replace(/^\s+|\s+$/g, '');
}
