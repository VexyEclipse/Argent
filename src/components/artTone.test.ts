import { describe, expect, it } from "vitest";
import { encode } from "blurhash";
import { artTone, brightBehindText, leaning } from "./artTone";

const W = 24;
const H = 14;
type Rgb = [number, number, number];
const picture = (at: (x: number, y: number) => Rgb) => {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.set([...at(x / W, y / H), 255], (y * W + x) * 4);
  return out;
};
const plain = (c: Rgb) => picture(() => c);

describe("leaning", () => {
  it("finds the colour, held low", () => {
    const blue = leaning(plain([20, 60, 200]));
    expect(blue.hue).toBeGreaterThan(210);
    expect(blue.hue).toBeLessThan(240);
    expect(blue.saturation).toBeLessThanOrEqual(0.28);
  });

  it("leaves grey art grey", () => {
    expect(leaning(plain([120, 120, 120])).saturation).toBe(0);
    expect(leaning(plain([0, 0, 0])).saturation).toBe(0);
  });

  it("goes by the colourful part of a mostly grey picture, faintly", () => {
    const lamp = leaning(picture((x) => (x > 0.85 ? [220, 40, 30] : [90, 90, 92])));
    expect(lamp.hue < 20 || lamp.hue > 340).toBe(true);
    expect(lamp.saturation).toBeLessThan(0.28);
    expect(lamp.saturation).toBeGreaterThan(0);
  });
});

describe("brightBehindText", () => {
  it("adds nothing to dark art and everything to white", () => {
    expect(brightBehindText(plain([30, 34, 40]), W, H)).toBe(0);
    expect(brightBehindText(plain([250, 250, 250]), W, H)).toBe(1);
  });

  it("looks where the text is, not at the other side", () => {
    expect(
      brightBehindText(
        picture((x) => (x > 0.7 ? [255, 255, 255] : [25, 25, 25])),
        W,
        H,
      ),
    ).toBe(0);
    expect(
      brightBehindText(
        picture((x) => (x < 0.5 ? [240, 240, 240] : [25, 25, 25])),
        W,
        H,
      ),
    ).toBe(1);
  });
});

it("reads a BlurHash, and shrugs at a broken one", () => {
  const tone = artTone(encode(plain([235, 240, 250]) as Uint8ClampedArray<ArrayBuffer>, W, H, 4, 3))!;
  expect(tone.bright).toBe(1);
  expect(artTone("nonsense")).toBeNull();
  expect(artTone(undefined)).toBeNull();
});
