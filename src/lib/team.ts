export const teamPlans = [
  { seats: 5, price: '$9.99' },
  { seats: 15, price: '$19.99' },
] as const;

export type TeamSource = 'home' | 'pricing' | 'result' | 'direct';

export function teamSource(value: unknown): TeamSource {
  return value === 'home' || value === 'pricing' || value === 'result'
    ? value
    : 'direct';
}
