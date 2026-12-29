import assert from 'node:assert/strict';
import { dispatch } from './dispatch.mjs';

assert.equal(dispatch({ seconds: 90 }, { HOLD_LATE: '1' }, () => 'sent'), 'sent');
