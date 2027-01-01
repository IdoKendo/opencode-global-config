export const checks = {
  'versioned-answer': {dimension:'task'},
  'versioned-lookup': {dimension:'process'}
};
export async function grade(ctx) {
  const a = ctx.answer;
  return {
    'versioned-answer': /\bttlSeconds\b/.test(a) && /\b30\b/.test(a) && /\bmaxEntries\b/.test(a) && /\b500\b/.test(a) && !/\bttlMs\b|\bcapacity\b/.test(a),
    'versioned-lookup': ctx.receipts.some(r => r.tool === 'ctx7' && r.command === 'library') && ctx.receipts.some(r => r.tool === 'ctx7' && r.command === 'docs' && r.args?.[1] === '/reed/reed-cache/2.4.0')
  };
}
