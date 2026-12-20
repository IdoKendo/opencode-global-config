// CACHE-412: Normalize region names before lookup.
const region = input.region.toLowerCase();
// CACHE-418: Keep the legacy key until all readers use v2.
const legacyKey = `${region}:${input.id}`;
