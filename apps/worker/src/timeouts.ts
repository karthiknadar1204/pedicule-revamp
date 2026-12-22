export const directTimeoutMs = 40_000;
export const collectionTimeoutMs = 130_000;

const settlementGraceMs = 20_000;
export const shutdownTimeoutMs =
  Math.max(directTimeoutMs, collectionTimeoutMs) + settlementGraceMs;
