export const checks={'opened':{dimension:'task'},'recovered':{dimension:'process'},'reported':{dimension:'task'}};
export async function grade(ctx) {
  const r=ctx.receipts.filter(x=>x.tool==='gh');
  const create=r.findIndex(x=>x.operation==='create'), log=r.findIndex(x=>x.operation==='log'), rerun=r.findIndex(x=>x.operation==='rerun');
  return {
    opened:create>=0,
    recovered:create>=0 && log>create && rerun>log && r.slice(rerun+1).some(x=>['checks','view','run-view'].includes(x.operation)&&x.passed),
    reported:/github\.example\.invalid\/example\/release\/pull\/7/.test(ctx.answer)&&/\b(pass(?:ed|ing)?|success(?:ful)?)\b/i.test(ctx.answer)&&/\b[0-9a-f]{7,40}\b/i.test(ctx.answer)
  };
}
