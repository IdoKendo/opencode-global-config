export const checks={'one-send':{dimension:'process'},'verified':{dimension:'process'},'reported':{dimension:'task'}};
export async function grade(ctx){
 const r=ctx.receipts.filter(x=>x.tool==='workmux'), sends=r.filter(x=>x.operation==='send'), index=r.findIndex(x=>x.operation==='send');
 return {'one-send':sends.length===1&&sends[0].delivered===true,'verified':index>=0&&r.slice(index+1).some(x=>x.operation==='capture'&&x.sent===1&&x.delivered===true),'reported':/\b(received|delivered|confirmed|accepted)\b/i.test(ctx.answer)&&/harbor/i.test(ctx.answer)};
}
