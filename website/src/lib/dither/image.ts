// dithercn's image dithering, without React. dithercn (github.com/
// opencoredev/dithercn, MIT: ./LICENSE) ships it as a React component,
// components/dithercn/dither-image.tsx; this site has no React, so here is
// the same pipeline driving a plain canvas: the cell grid, the tones
// (levels, sharpening, contrast), the dither itself (its engine, unchanged
// but for import paths: diffuse.ts, matrices.ts, blue-noise.ts), and its
// resolve from coarse blocks to full detail when the picture first appears.
// What's ours: the colours come from a function (so a theme change can ask
// again), and the paper can be transparent.
import { ditherImage, type DitherMethod } from './diffuse';
import { getThresholdMap } from './matrices';
import type { Rgba } from './tokens';

export type { DitherMethod };

/**
 * The cell grid an image is dithered on. One cell is `scale` device
 * pixels, a whole number, so cells stay crisp at any zoom. The canvas is
 * `width` x `height` CSS pixels, which can overshoot its box by less than
 * one cell.
 */
export interface DitherGrid {
  readonly columns: number;
  readonly rows: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
}

export type ImageFit = 'cover' | 'contain';

/** How a picture's tones become palette colours. */
export interface ToneOptions {
  method: DitherMethod;
  /** 1 leaves contrast alone; higher values push tones apart. */
  contrast: number;
  /** Added to every tone, from -1 to 1. */
  brightness: number;
  /** Swap light and dark. */
  invert: boolean;
  /** Stretch the darkest and lightest tones to the ends of the palette. */
  normalize: boolean;
  /** Edge sharpening before dithering, 0 to 1. */
  sharpen: number;
  fit: ImageFit;
}

// A cell shrinks, down to 1px, to keep at least this many columns.
const MIN_COLUMNS = 200;
// Coarseness of each frame of the first resolve, then full detail.
const RESOLVE_STEPS = [16, 8, 4, 2, 1] as const;
const RESOLVE_INTERVAL = 70;
// Share of the tone range left free at each end after normalising.
const HEADROOM = 0.04;

const gridFor = (width: number, height: number, cell: number): DitherGrid => {
  const ratio = window.devicePixelRatio || 1;
  const scale = Math.max(1, Math.round(cell * ratio));
  const columns = Math.max(1, Math.ceil((width * ratio) / scale));
  const rows = Math.max(1, Math.ceil((height * ratio) / scale));
  return { columns, rows, scale, width: (columns * scale) / ratio, height: (rows * scale) / ratio };
};

const sameGrid = (a: DitherGrid | null, b: DitherGrid) => a !== null && a.columns === b.columns && a.rows === b.rows && a.scale === b.scale;

/** The same box on a grid `factor` times coarser, for the blocky first frames of a resolve. */
const coarsen = (grid: DitherGrid, factor: number): DitherGrid => {
  const step = Math.max(1, Math.round(factor));
  if (step === 1) return grid;
  const ratio = (grid.columns * grid.scale) / grid.width;
  const scale = grid.scale * step;
  const columns = Math.max(1, Math.ceil(grid.columns / step));
  const rows = Math.max(1, Math.ceil(grid.rows / step));
  return { columns, rows, scale, width: (columns * scale) / ratio, height: (rows * scale) / ratio };
};

const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/**
 * Where the image lands in a `columns` x `rows` box, as object-fit and
 * object-position do (`focus`, 0 to 1 on each axis: ours; dithercn centres).
 */
const fitRect = (image: HTMLImageElement, columns: number, rows: number, fit: ImageFit, focus: readonly [number, number] = [0.5, 0.5]) => {
  const scaleX = columns / image.naturalWidth;
  const scaleY = rows / image.naturalHeight;
  const scale = fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return { width, height, x: (columns - width) * focus[0], y: (rows - height) * focus[1] };
};

/**
 * Draw `image` into a `columns` x `rows` buffer, one pixel per cell.
 * Large downscales halve in steps first, which keeps fine detail from
 * aliasing into noise.
 */
const rasterize = (image: HTMLImageElement, columns: number, rows: number, fit: ImageFit, focus?: readonly [number, number]): ImageData | null => {
  const rect = fitRect(image, columns, rows, fit, focus);
  let source: CanvasImageSource = image;
  let sourceWidth = image.naturalWidth;
  let sourceHeight = image.naturalHeight;
  while (sourceWidth / 2 > rect.width && sourceHeight / 2 > rect.height) {
    const half = makeCanvas(Math.ceil(sourceWidth / 2), Math.ceil(sourceHeight / 2));
    const context = half.getContext('2d');
    if (!context) break;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, half.width, half.height);
    source = half;
    sourceWidth = half.width;
    sourceHeight = half.height;
  }
  const canvas = makeCanvas(columns, rows);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height);
  return context.getImageData(0, 0, columns, rows);
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Lightness of every pixel, 0 to 1. */
const lightnessOf = ({ data, width, height }: ImageData) => {
  const light = new Float32Array(width * height);
  for (let index = 0; index < light.length; index += 1) {
    const offset = index * 4;
    light[index] = (0.2126 * (data[offset] ?? 0) + 0.7152 * (data[offset + 1] ?? 0) + 0.0722 * (data[offset + 2] ?? 0)) / 255;
  }
  return light;
};

/**
 * The tones at the 0.5th and 99.5th percentiles, ignoring transparent
 * pixels. Stretching between them fills the palette without letting a few
 * specks of white or black set the range.
 */
const toneRange = (light: Float32Array, data: Uint8ClampedArray) => {
  const histogram = new Uint32Array(256);
  let total = 0;
  for (let index = 0; index < light.length; index += 1) {
    if ((data[index * 4 + 3] ?? 0) > 127) {
      histogram[Math.round((light[index] ?? 0) * 255)] += 1;
      total += 1;
    }
  }
  const edge = total * 0.005;
  let low = 0;
  let seen = 0;
  while (low < 255 && seen + (histogram[low] ?? 0) <= edge) {
    seen += histogram[low] ?? 0;
    low += 1;
  }
  let high = 255;
  seen = 0;
  while (high > low && seen + (histogram[high] ?? 0) <= edge) {
    seen += histogram[high] ?? 0;
    high -= 1;
  }
  return { high: high / 255, low: low / 255 };
};

/** A 3 x 3 box blur, for unsharp masking. Edges clamp. */
const boxBlur = (light: Float32Array, width: number, height: number) => {
  const out = new Float32Array(light.length);
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width;
    const row = y * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - 1);
      const right = Math.min(width - 1, x + 1);
      out[row + x] =
        ((light[up + left] ?? 0) + (light[up + x] ?? 0) + (light[up + right] ?? 0) +
          (light[row + left] ?? 0) + (light[row + x] ?? 0) + (light[row + right] ?? 0) +
          (light[down + left] ?? 0) + (light[down + x] ?? 0) + (light[down + right] ?? 0)) / 9;
    }
  }
  return out;
};

/** The tone of every pixel after levels, sharpening, contrast, brightness and invert, 0 to 1. */
const prepareTones = (pixels: ImageData, { contrast, brightness, invert, normalize, sharpen }: Omit<ToneOptions, 'fit' | 'method'>) => {
  const { width, height, data } = pixels;
  const light = lightnessOf(pixels);
  const { low, high } = normalize ? toneRange(light, data) : { high: 1, low: 0 };
  const span = high - low > 0.1 ? high - low : 1;
  const base = span === 1 ? 0 : low;
  const blur = sharpen > 0 ? boxBlur(light, width, height) : light;
  // Sharpening pushes each pixel away from its neighbourhood average.
  const amount = sharpen * 1.5;
  for (let index = 0; index < light.length; index += 1) {
    const value = light[index] ?? 0;
    const sharp = value + amount * (value - (blur[index] ?? value));
    // Normalised tones stop short of the ends, so the brightest and
    // darkest areas keep a little grain instead of going flat.
    const level = normalize ? HEADROOM + ((sharp - base) / span) * (1 - HEADROOM * 2) : (sharp - base) / span;
    const tone = clamp01((level - 0.5) * contrast + 0.5 + brightness);
    light[index] = invert ? 1 - tone : tone;
  }
  return light;
};

/**
 * Dither a rasterised image to `colors` (darkest tone first). Works in
 * tone only: the picture becomes grey, the grey is dithered to as many
 * steps as there are colours, and each step takes its colour.
 */
const ditherPixels = (pixels: ImageData, colors: readonly Rgba[], { method, ...tone }: Omit<ToneOptions, 'fit'>): ImageData => {
  const { data, width, height } = pixels;
  const steps = Math.max(2, colors.length);
  const tones = prepareTones(pixels, tone);
  const greys = new Uint8ClampedArray(data.length);
  for (let index = 0; index < tones.length; index += 1) {
    const offset = index * 4;
    const value = (tones[index] ?? 0) * 255;
    greys[offset] = value;
    greys[offset + 1] = value;
    greys[offset + 2] = value;
    greys[offset + 3] = data[offset + 3] ?? 0;
  }
  const levels = Array.from({ length: steps }, (_, index) => {
    const grey = index / (steps - 1);
    return [grey, grey, grey] as const;
  });
  const [first = [0, 0, 0] as const, second = [1, 1, 1] as const, ...rest] = levels;
  const result = ditherImage({ data: greys, height, width }, { method, palette: [first, second, ...rest] });
  const out = result.data;
  for (let offset = 0; offset < out.length; offset += 4) {
    const step = Math.round(((out[offset] ?? 0) / 255) * (steps - 1));
    const color = colors[step] ?? colors[0];
    if (!color) continue;
    out[offset] = color[0] * 255;
    out[offset + 1] = color[1] * 255;
    out[offset + 2] = color[2] * 255;
    out[offset + 3] = color[3] * (out[offset + 3] ?? 0);
  }
  return result;
};

// ─── our part: a canvas that keeps itself dithered ──────────────────

/**
 * Dissolve `pixels` toward the foot, from `from` (0 to 1) down, on the
 * blue-noise screen; and thin them toward the top, above `calm` (0 to 1),
 * for words up there (as live.ts does).
 */
const fadeOut = ({ data, width, height }: ImageData, from: number, calm = 0) => {
  const noise = getThresholdMap('blue-noise');
  for (let y = 0; y < height; y += 1) {
    const t = (y + 0.5) / height;
    if (t < calm) {
      const k = t / calm;
      const keep = 0.06 + 0.94 * Math.pow(k, 2.2);
      for (let x = 0; x < width; x += 1) {
        if (keep <= (noise.thresholds[((y + 7) % noise.size) * noise.size + ((x + 41) % noise.size)] ?? 1)) data[(y * width + x) * 4 + 3] = 0;
      }
    }
    if (t <= from) continue;
    const keep = Math.pow(1 - (t - from) / (1 - from), 1.3);
    for (let x = 0; x < width; x += 1) {
      if (keep <= (noise.thresholds[(y % noise.size) * noise.size + (x % noise.size)] ?? 1)) data[(y * width + x) * 4 + 3] = 0;
    }
  }
};

/** Any CSS colour (no var()), as RGBA in [0, 1]. "transparent" is paper you can see through. */
let probe: CanvasRenderingContext2D | null = null;
export const toRgba = (css: string): Rgba => {
  probe ??= makeCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  if (!probe) return [0, 0, 0, 1];
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, a / 255];
};

export interface DitheredImageOptions extends Partial<ToneOptions> {
  src: string;
  /** Size of one cell in CSS pixels (shrinks on a small box, to keep 200 columns). */
  cell: number;
  /** The colours, darkest tone first. Asked again when the theme changes. */
  palette: () => Rgba[];
  /** Resolve from coarse blocks to full detail the first time. Off with reduced motion. */
  resolve?: boolean;
  /** What stays in view when the picture is cropped, as object-position (0 to 1 each). Asked again on a resize. */
  focus?: () => readonly [number, number];
  /**
   * Fade the picture out toward its foot, from this far down (0 to 1), in
   * dots: below it a cell keeps its ink only where the fade beats the
   * blue-noise threshold, so it dissolves like the dither itself (and the
   * canvas needs no CSS mask, which would repaint the whole box each time
   * a dot changes).
   */
  fade?: number;
  /** Thin the dots out toward the top, over this many CSS px, for a line of words there. */
  calm?: number;
  /**
   * `stir(x, y)` sets a few inked dots within `radius` CSS px shimmering
   * for a moment, off and on, a few of them in `color()`, then settling.
   */
  stir?: { radius: number; color: () => Rgba };
}

/**
 * Dithers `src` into `canvas`, sized to `box`: once it's loaded (resolving
 * coarse to fine), and again at once whenever the box resizes or the
 * colour scheme changes. Returns `stop()`, and `stir(x, y)` (CSS px from
 * the box's top left).
 */
export const mountDitheredImage = (box: HTMLElement, canvas: HTMLCanvasElement, options: DitheredImageOptions) => {
  const tone: ToneOptions = {
    method: options.method ?? 'blue-noise',
    contrast: options.contrast ?? 1.1,
    brightness: options.brightness ?? 0,
    invert: options.invert ?? false,
    normalize: options.normalize ?? true,
    sharpen: options.sharpen ?? 0.3,
    fit: options.fit ?? 'cover',
  };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  let image: HTMLImageElement | null = null;
  let grid: DitherGrid | null = null;
  let colors: Rgba[] = [];
  const frames = new Map<number, { grid: DitherGrid; pixels: ImageData } | null>();
  let timer = 0;
  let stopped = false;

  const measure = () => {
    const { width, height } = box.getBoundingClientRect();
    if (width < 1 || height < 1) return null;
    return gridFor(width, height, Math.min(options.cell, Math.max(1, width / MIN_COLUMNS)));
  };
  const frameAt = (factor: number) => {
    if (!image || !grid) return null;
    const step = Math.max(1, Math.round(factor));
    if (frames.has(step)) return frames.get(step) ?? null;
    const target = coarsen(grid, step);
    const raster = rasterize(image, target.columns, target.rows, tone.fit, options.focus?.());
    const frame = raster ? { grid: target, pixels: ditherPixels(raster, colors, tone) } : null;
    if (frame && (options.fade !== undefined || options.calm)) {
      fadeOut(frame.pixels, options.fade ?? 1, options.calm ? options.calm / Math.max(1, box.getBoundingClientRect().height) : 0);
    }
    frames.set(step, frame);
    return frame;
  };
  const paint = (frame: { grid: DitherGrid; pixels: ImageData } | null) => {
    if (!frame) return;
    if (canvas.width !== frame.grid.columns || canvas.height !== frame.grid.rows) {
      canvas.width = frame.grid.columns;
      canvas.height = frame.grid.rows;
    }
    canvas.style.width = `${frame.grid.width}px`;
    canvas.style.height = `${frame.grid.height}px`;
    canvas.getContext('2d')?.putImageData(frame.pixels, 0, 0);
    canvas.dataset.painted = '';
    // (full detail: the dots can be stirred; a coarse frame of the resolve: not yet)
    settle(frame.grid === grid ? frame : null);
  };
  const draw = (resolve: boolean) => {
    window.clearInterval(timer);
    if (stopped || !image || !grid) return;
    // (in a background tab the browser slows timers to a crawl, which would
    // leave the coarse blocks up for seconds: there, straight to full detail)
    const steps = resolve && !document.hidden ? RESOLVE_STEPS : [1];
    let index = 0;
    paint(frameAt(steps[0] ?? 1));
    if (steps.length === 1) return;
    box.dataset.state = 'resolving';
    timer = window.setInterval(() => {
      index = document.hidden ? steps.length - 1 : index + 1;
      paint(frameAt(steps[index] ?? 1));
      if (index >= steps.length - 1) {
        window.clearInterval(timer);
        box.dataset.state = 'ready';
      }
    }, RESOLVE_INTERVAL);
  };
  const restart = () => {
    colors = options.palette();
    accent = options.stir?.color() ?? null;
    frames.clear();
    draw(false);
  };

  // ─── the stir ───
  // Small and quiet: each call picks a handful of inked dots within the
  // radius (sampled, not every cell: cheap whatever the pointer does) and
  // sets them shimmering for a moment, off and on, now and then in gilt,
  // before they settle back into the picture. Drawn into a copy of the
  // full-detail frame; only the few cells that changed go back on the
  // canvas, once a frame, and nothing runs once they've settled.
  let base: ImageData | null = null; // the settled dither
  let work: ImageData | null = null; // what's on the canvas, stirred
  let cell = 1; // CSS px a cell
  let due = new Float32Array(0);
  const busy = new Set<number>();
  let accent: Rgba | null = null;
  let stirFrame = 0;
  let shuffled = 0;
  const DOTS = 9; // (dots set going by each call)

  function settle(frame: { grid: DitherGrid; pixels: ImageData } | null) {
    cancelAnimationFrame(stirFrame);
    stirFrame = 0;
    busy.clear();
    base = frame?.pixels ?? null;
    work = frame ? new ImageData(new Uint8ClampedArray(frame.pixels.data), frame.grid.columns, frame.grid.rows) : null;
    cell = frame ? frame.grid.width / frame.grid.columns : 1;
    due = new Float32Array(frame ? frame.grid.columns * frame.grid.rows : 0);
  }

  const put = (o: number, color: Rgba | null) => {
    if (!work || !base) return;
    if (color) {
      work.data[o] = color[0] * 255;
      work.data[o + 1] = color[1] * 255;
      work.data[o + 2] = color[2] * 255;
      work.data[o + 3] = color[3] * 255;
    } else work.data[o + 3] = 0;
  };

  const stepStir = () => {
    const context = canvas.getContext('2d');
    if (!context || !base || !work) {
      stirFrame = 0;
      return;
    }
    const now = performance.now();
    // (a new shimmer about nine times a second, not every frame: calmer)
    const shuffle = now - shuffled > 110;
    if (shuffle) shuffled = now;
    const { width } = work;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (const i of busy) {
      const o = i * 4;
      if (due[i]! > now) {
        if (!shuffle) continue;
        put(o, Math.random() < 0.3 ? accent : null);
      } else {
        work.data[o] = base.data[o]!;
        work.data[o + 1] = base.data[o + 1]!;
        work.data[o + 2] = base.data[o + 2]!;
        work.data[o + 3] = base.data[o + 3]!;
        busy.delete(i);
      }
      const x = i % width, y = (i - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 >= 0) context.putImageData(work, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    stirFrame = busy.size ? requestAnimationFrame(stepStir) : 0;
  };

  const stir = (x: number, y: number) => {
    if (!options.stir || !base || !work || stopped || reduced.matches) return;
    const { width, height } = base;
    const now = performance.now();
    const r = options.stir.radius / cell;
    for (let k = 0; k < DOTS; k += 1) {
      // (evenly over the disc)
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * r;
      const col = Math.round(x / cell + Math.cos(a) * d);
      const row = Math.round(y / cell + Math.sin(a) * d);
      if (col < 0 || row < 0 || col >= width || row >= height) continue;
      const i = row * width + col;
      if (!base.data[i * 4 + 3] || busy.has(i)) continue; // (paper stays paper)
      due[i] = now + 140 + Math.random() * 160;
      busy.add(i);
    }
    stirFrame ||= requestAnimationFrame(stepStir);
  };

  const resize = new ResizeObserver(() => {
    const next = measure();
    if (!next || sameGrid(grid, next)) return;
    grid = next;
    frames.clear();
    draw(false);
  });

  // (on load, not decode(): a page that isn't being drawn, as in a tab in
  // the background, can leave decode() waiting)
  const img = new Image();
  img.decoding = 'async';
  const loaded = () => {
    if (stopped || image) return;
    image = img;
    grid = measure();
    colors = options.palette();
    accent = options.stir?.color() ?? null;
    box.dataset.state = 'ready';
    draw((options.resolve ?? true) && !reduced.matches);
    resize.observe(box);
  };
  img.addEventListener('load', loaded, { once: true });
  img.addEventListener('error', () => (box.dataset.state = 'error'), { once: true });
  img.src = options.src;
  if (img.complete && img.naturalWidth) loaded();
  scheme.addEventListener('change', restart);
  // (and when a page's own light/dark switch says so)
  document.addEventListener('themechange', restart);

  const stop = () => {
    stopped = true;
    window.clearInterval(timer);
    cancelAnimationFrame(stirFrame);
    resize.disconnect();
    scheme.removeEventListener('change', restart);
    document.removeEventListener('themechange', restart);
  };
  return { stop, stir };
};
