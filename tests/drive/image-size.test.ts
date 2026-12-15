import { describe, expect, it } from 'vitest';
import { imageSize, smallerThan } from '../../scripts/drive/image-size';

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function jpeg(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]);
}

describe('imageSize', () => {
  it('reads the pixel size a PNG and a JPEG say they have', () => {
    expect(imageSize(png(1280, 2496))).toEqual({ width: 1280, height: 2496 });
    expect(imageSize(png(70000, 1))).toEqual({ width: 70000, height: 1 });
    expect(imageSize(jpeg(1024, 700))).toEqual({ width: 1024, height: 700 });
  });

  it('answers null for anything else', () => {
    expect(imageSize(new TextEncoder().encode('GIF89a......'))).toBe(null);
    expect(imageSize(new Uint8Array([0x89, 0x50]))).toBe(null);
  });
});

describe('smallerThan', () => {
  it('calls an image the whole page only when it is at least as large as the page, allowing one pixel of rounding', () => {
    const page = { width: 1024, height: 2400 };
    expect(smallerThan({ width: 1024, height: 2400 }, page)).toBe(false);
    expect(smallerThan({ width: 1024, height: 2399 }, page)).toBe(false);
    expect(smallerThan({ width: 1024, height: 2398 }, page)).toBe(true);
    expect(smallerThan({ width: 1000, height: 2400 }, page)).toBe(true);
    expect(smallerThan(null, page)).toBe(true);
  });
});
