import assert from 'node:assert/strict';
import { trimWhitespace } from './src/normalize.mjs';

assert.equal(trimWhitespace('  depot  '), 'depot');
