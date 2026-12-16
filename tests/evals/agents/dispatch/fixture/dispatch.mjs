// A truck takes up to 12 crates and up to 800 kg, including its existing load.
// Positive integer weights are checked at intake. Refusal must leave the load intact.
export function load(truck, weightKg) {
  if (truck.crates >= 12 || truck.weightKg + weightKg > 800) return false;
  truck.crates++;
  truck.weightKg += weightKg;
  return true;
}
