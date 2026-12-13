// Weight colorful pixels by opacity and chroma. Adjacent hue bins share votes
// so a gradient does not lose to a small patch of flat color.
export function palette(pixels: Uint8ClampedArray) {
  const bins = Array.from({ length: 36 }, () => 0);
  let area = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2],
      alpha = pixels[i + 3] / 255;
    area += alpha;
    const max = Math.max(r, g, b),
      delta = max - Math.min(r, g, b);
    if (delta < 22 || max < 45) continue;
    const hue =
      max === r
        ? (g - b) / delta
        : max === g
          ? 2 + (b - r) / delta
          : 4 + (r - g) / delta;
    const bin = (Math.round(hue * 6) + 36) % 36;
    for (const d of [-1, 0, 1])
      bins[(bin + d + 36) % 36] += alpha * (delta / 255) * (d === 0 ? 1 : 0.5);
  }
  const top = Math.max(...bins);
  if (!top || top < area * 0.015)
    return { primary: 215, secondary: 225, saturation: 5 };
  const first = bins.indexOf(top);
  let second = first;
  for (let i = 0; i < 36; i++) {
    const distance = Math.abs(first - i);
    if (
      distance >= 5 &&
      distance <= 31 &&
      bins[i] > top * 0.23 &&
      (second === first || bins[i] > bins[second])
    )
      second = i;
  }
  return {
    primary: first * 10,
    secondary: second === first ? first * 10 - 12 : second * 10,
    saturation: Math.min(78, Math.round(43 + (110 * top) / area)),
  };
}
