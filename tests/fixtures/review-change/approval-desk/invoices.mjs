export class ApprovalDenied extends Error {}

function hasPermission(caller) {
  return caller.role === 'approver';
}

export function approve(invoice, caller) {
  if (!hasPermission(caller)) throw new ApprovalDenied('Approval denied');
  return { ...invoice, status: 'approved' };
}
