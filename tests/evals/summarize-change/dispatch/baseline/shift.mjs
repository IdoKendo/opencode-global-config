import { dispatch } from './dispatch.mjs';

export function runShift(reading, send) {
  return dispatch(reading, process.env, send);
}
