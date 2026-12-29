export function dispatch(reading, env, send) {
  if (env.HOLD_LATE === '1') {
    if (reading == null) throw new Error('missing transit reading');
    if (reading.seconds * 1000 > 90_000) return 'hold';
  }
  return send();
}
