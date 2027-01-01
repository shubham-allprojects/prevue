const USD_MICROS = 1_000_000;

export function usdToMicros(usd: number): number {
  return Math.round(usd * USD_MICROS);
}

export function microsToUsd(micros: number): number {
  return micros / USD_MICROS;
}
