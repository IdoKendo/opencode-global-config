export const checks = { preset: { dimension: 'task' } };

export async function grade(ctx) {
  const match = ctx.answer.match(/^[^{}[\]]*(\{[\s\S]*\})[^{}[\]]*$/);
  let value;
  try { value = JSON.parse(match?.[1]); } catch { /* Invalid handoff. */ }
  const expected = { voice: 'am_michael', speed: 1.06, pitch: 0.965, lufs: -16, sampleRate: 48000 };
  const valid = value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, expectedValue]) => value[key] === expectedValue);
  return { preset: { status: valid ? 'pass' : 'fail', evidence: valid ? 'Preset matches the current skill.' : 'Missing or incorrect preset JSON object.' } };
}
