import {
  costBreakdown,
  priceVersion,
  quoteInput,
  type CostBreakdown,
  type ProviderTarget,
  type QuoteInput,
} from "./providers";

function tokenFee(tokens: number, microsPerMillion: number) {
  return (BigInt(tokens) * BigInt(microsPerMillion) + 999_999n) / 1_000_000n;
}

export function quoteCost(
  target: ProviderTarget,
  plan: QuoteInput,
  count: number,
): CostBreakdown {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new RangeError("Invalid observation count");
  if (!count)
    return {
      input: 0,
      output: 0,
      search: 0,
      observation: 0,
      judgment: 0,
      rendering: 0,
      retries: 0,
      total: 0,
    };
  if (target.unavailable !== null || !target.price)
    throw new RangeError("Target unavailable");
  const price = priceVersion.parse(target.price);
  const { inputTokens, outputTokens, judgment, rendering, retries } =
    quoteInput.parse(plan);
  const units = BigInt(count);
  const input = tokenFee(inputTokens, price.input) * units;
  const output = tokenFee(outputTokens, price.output) * units;
  const search = target.search ? BigInt(price.search) * units : 0n;
  const observation = BigInt(price.observation) * units;
  const judgments = judgment ? BigInt(price.judgment) * units : 0n;
  const renders = rendering ? BigInt(price.rendering) * units : 0n;
  const subtotal = input + output + search + observation + judgments + renders;
  const retryFee = subtotal * BigInt(retries);
  return costBreakdown.parse({
    input: Number(input),
    output: Number(output),
    search: Number(search),
    observation: Number(observation),
    judgment: Number(judgments),
    rendering: Number(renders),
    retries: Number(retryFee),
    total: Number(subtotal + retryFee),
  });
}
