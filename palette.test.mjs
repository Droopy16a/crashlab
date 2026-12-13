import test from "node:test";
import assert from "node:assert/strict";
import { palette } from "./app/palette.ts";

test("the ambient palette ignores transparent pixels and white lettering", () => {
  const colors = palette(
    new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 255, 0, 255, 128, 0, 255]),
  );
  assert.equal(colors.primary, 30);
  assert.ok(colors.saturation > 50);
});
test("multicolor marks retain their secondary color and neutral logos stay muted", () => {
  assert.equal(
    palette(new Uint8ClampedArray([0, 255, 255, 255, 128, 0, 255, 200]))
      .secondary,
    270,
  );
  assert.ok(
    palette(new Uint8ClampedArray([30, 31, 32, 255, 255, 255, 255, 255]))
      .saturation < 10,
  );
});
