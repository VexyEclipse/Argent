// What a picture's BlurHash says about it before it has loaded: the colour it leans to, for
// tinting the page around it, and how bright it is where text goes over it.

import { useMemo, type CSSProperties } from "react";
import { decode, isBlurhashValid } from "blurhash";

const WIDTH = 24;
const HEIGHT = 14;

/** Up to this bright (0–1, as the eye sees it), the hero's usual shade keeps grey text readable… */
const BRIGHT_FROM = 0.5;
/** …and this bright needs all the extra there is. */
const BRIGHT_FULL = 0.9;
/** Held low, so a page reads as charcoal with a cast, never as a colour. */
const MOST_SATURATION = 0.28;

export interface ArtTone {
  /** Degrees. */
  hue: number;
  /** 0–1, already held low. */
  saturation: number;
  /** 0 on dark art, 1 on art too bright to read on: how much extra shade the text needs. */
  bright: number;
}

type Pixels = ArrayLike<number>;

/** The hue the picture leans to: colourful parts count for more than grey ones. */
export function leaning(pixels: Pixels): { hue: number; saturation: number } {
  let r = 0;
  let g = 0;
  let b = 0;
  let weights = 0;
  let chroma = 0;
  const count = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const spread = (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) - Math.min(pixels[i], pixels[i + 1], pixels[i + 2])) / 255;
    const w = spread * spread + 0.0001;
    r += pixels[i] * w;
    g += pixels[i + 1] * w;
    b += pixels[i + 2] * w;
    weights += w;
    chroma += spread;
  }
  [r, g, b] = [r / weights, g / weights, b / weights];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d < 1) return { hue: 0, saturation: 0 };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  // A mostly grey picture with one red lamp in it gets a hint of red, not a red page.
  return { hue: Math.round(h * 60), saturation: Math.min(MOST_SATURATION, (chroma / count) * 1.6) };
}

/** How bright the picture is behind the text: its left side and lower half, by its brighter parts. */
export function brightBehindText(pixels: Pixels, width: number, height: number): number {
  const lights: number[] = [];
  for (let y = Math.floor(height * 0.3); y < height; y++)
    for (let x = 0; x < width * 0.6; x++) {
      const i = (y * width + x) * 4;
      lights.push((0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255);
    }
  lights.sort((a, b) => a - b);
  // The upper quarter: white sky behind half the words is enough to lose them.
  const light = lights[Math.floor(lights.length * 0.75)] ?? 0;
  return Math.max(0, Math.min(1, (light - BRIGHT_FROM) / (BRIGHT_FULL - BRIGHT_FROM)));
}

export function artTone(hash: string | undefined): ArtTone | null {
  if (!hash) return null;
  try {
    if (!isBlurhashValid(hash).result) return null;
    const pixels = decode(hash, WIDTH, HEIGHT);
    return { ...leaning(pixels), bright: brightBehindText(pixels, WIDTH, HEIGHT) };
  } catch {
    return null;
  }
}

/** CSS variables from a picture: --art-tint for the page's background, --bright for the shade over the art. */
export function useArtTone(hash: string | undefined): CSSProperties {
  return useMemo(() => {
    const tone = artTone(hash);
    if (!tone) return {};
    return {
      "--art-tint": `hsl(${tone.hue} ${Math.round(tone.saturation * 100)}% 6.5%)`,
      "--bright": tone.bright.toFixed(2),
    } as CSSProperties;
  }, [hash]);
}
