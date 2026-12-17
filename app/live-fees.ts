let rates = { feeBps: 5, makerFeeBps: 2 };
export function liveFees() {
  return rates;
}
export function configureFees(feeBps: number, makerFeeBps: number) {
  if (
    ![feeBps, makerFeeBps].every(
      (x) => Number.isFinite(x) && x >= 0 && x <= 100,
    )
  )
    throw Error("Choose fees between 0 and 100 bps.");
  rates = { feeBps, makerFeeBps };
  return rates;
}
