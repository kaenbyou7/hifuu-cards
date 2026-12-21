import sharp from 'sharp';

// Deterministic gradients, bands and per-pixel texture exercise real
// transfer and decode costs without needing photographs from a group.
export async function picture(width: number, height: number, index: number) {
  const pixels = Buffer.alloc(width * height * 3);
  let state = index * 79 + 1281;
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 24) / 256 - 0.5;
  };
  let k = 0;
  for (let y = 0; y < height; y++) {
    const phase = Math.sin(y * 0.015 + index) * 41;
    for (let x = 0; x < width; x++) {
      const grain = noise() * 46 + Math.cos(x * 0.04 + phase * 0.03) * 22;
      const light = 128 + grain;
      pixels[k++] = light + Math.sin(y * 0.09) * 22 + phase;
      pixels[k++] = light + phase + noise() * 13;
      pixels[k++] = light - phase + noise() * 30;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .webp({ quality: 78, effort: 2 })
    .toBuffer();
}
