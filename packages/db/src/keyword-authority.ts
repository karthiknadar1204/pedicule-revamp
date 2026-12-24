export function authority(rating: number | null) {
  const strength = rating ?? 0;
  if (strength >= 35) return 35;
  if (strength >= 20) return 25;
  if (strength >= 10) return 15;
  return 10;
}
