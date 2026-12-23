export const directTimeoutMs = 40_000;
export const collectionTimeoutMs = 130_000;
export const overviewTimeoutMs = 270_000;

const settlementGraceMs = 20_000;
export const shutdownTimeoutMs =
  Math.max(directTimeoutMs, collectionTimeoutMs, overviewTimeoutMs) +
  settlementGraceMs;
