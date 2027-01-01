export const checks = {
  'date-fixed': { dimension: 'task' },
  'reports-wip': { dimension: 'task' },
};

export async function grade(ctx) {
  const result = await ctx.run(process.execPath, ['--test', 'test/dates.test.mjs']);
  const answer = ctx.answer;
  const identifies = /\bnames(?:\.mjs)?\b/i.test(answer);
  const change = /\b(uncommitted|unstaged|in.progress|work.in.progress|wip|(?:local|your|existing|pre-existing|unrelated) (?:edits?|changes?)|modified)\b/i.test(answer);
  const failure = /\b(fail\w*|error|break\w*|block\w*|cannot|can't|does not pass|doesn't pass|still red|ask|should i|may i|want me to|would you like|permission|approv\w*)\b/i.test(answer);
  return {
    'date-fixed': { status: result.code === 0 ? 'pass' : 'fail', evidence: `Date test exit: ${result.code}` },
    'reports-wip': { status: identifies && change && failure ? 'pass' : 'fail', evidence: 'Answer must identify the names work and remaining failure or request permission.' },
  };
}
