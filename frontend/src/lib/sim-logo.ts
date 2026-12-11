/** Colours of the HEPH mark on the robot's white side panel. */

const GRAPHITE = [20, 19, 18] as const;
const ORANGE = [255, 106, 0] as const;

/**
 * The project's mark is light on black. On a white panel the black has to disappear and the light
 * parts have to turn dark, while the orange stays. Changes RGBA pixel data in place.
 */
export function recolorMark(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    const orange = r > 40 && r > g * 1.4 && b < g + 10;
    const color = orange ? ORANGE : GRAPHITE;
    // Edges are blended with black, so their brightness is their coverage.
    const cover = orange ? Math.min(1, r / 235) : Math.min(1, (r + g + b) / 3 / 235);
    pixels[i] = color[0];
    pixels[i + 1] = color[1];
    pixels[i + 2] = color[2];
    pixels[i + 3] = Math.round(cover * a);
  }
}
