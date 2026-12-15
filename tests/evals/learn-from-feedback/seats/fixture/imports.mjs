export function importPlan({ plan, seats }) {
  if (!Number.isInteger(seats) || seats < (plan === 'trial' ? 0 : 1)) {
    throw new RangeError('Invalid seat count');
  }
  return { plan, seats };
}
