// The banner, alive: the same dither as image.ts (a picture's tones on
// dithercn's blue-noise screen, in three tones), but drawn by the GPU every
// frame, so it can move: a soft mist drifts slowly across the fresco,
// lightening the dots as it passes, the way dithercn's own banners drift
// (DitherShader, a field of tone on its threshold screen). One fragment a
// cell, on a canvas one pixel a cell, scaled up crisp by CSS.
//
// It also resolves from coarse blocks to fine dots when it first appears,
// dissolves toward its foot, and shimmers a few dots in gilt where the
// pointer is.
//
// Or, in colour (`colour`), a picture that's its colours rather than its
// tones (the tulips): each cell takes one of a few colours, the picture's
// own inks (the page says which: read off the picture, not averaged out of
// it, where an airbrush's blends would come out pink and khaki). A cell's
// colour is taken as a blend of two of them (whichever pair comes closest)
// and it takes one or the other, on the same blue noise, as much of each as
// the blend has: so a blend becomes a speckle of the two, as an airbrush
// leaves it. The first is the paper (the page itself). And
// instead of the mist, a breeze: the picture bends from its foot in gusts,
// the grass's roots still and the flowers' heads swaying. With reduced motion it's one still frame. It rests while off
// screen or in a background tab, and draws at most 30 times a second (the
// mist is slow). Without WebGL, `mountLiveDither` returns null and the page
// uses the still one (image.ts).
import { BLUE_NOISE_64 } from './matrices';
import type { Rgba } from './tokens';

export interface LiveDitherOptions {
  src: string;
  /** Cell size in CSS px. */
  cell: number;
  /** 1 leaves contrast alone. */
  contrast?: number;
  /** What stays in view when the picture is cropped, as object-position. Asked again on a resize. */
  focus?: () => readonly [number, number];
  /** Fade out toward the foot from this far down (0 to 1). */
  fade?: number;
  /** Thin the dots out toward the top, over this many CSS px, for a line of words there. */
  calm?: number;
  /** How much the drifting mist lightens, 0 to 1. */
  mist?: number;
  /** In the light only, lift the tones toward the paper, 0 to 1: fewer and
   *  lighter dots, where the dark parts of a picture would otherwise ink it
   *  thick. (In the dark it's the light parts that take the ink.) */
  lift?: number;
  /** In the light only, its own settings for what's above (and two more),
   *  where the dark's would leave it soft: in the light the dark parts take
   *  the ink, so the forms are drawn by their shadows, and those want more
   *  contrast and harder edges to read than the dark's light dots do.
   *  `half` is the middle tone's strength (0.42 of the ink in the dark);
   *  `sharpen`, how hard each cell's set against its neighbours (0.5). */
  light?: { contrast?: number; mist?: number; half?: number; sharpen?: number; fade?: number; calm?: number };
  /** The ink, and the gilt of the shimmer; and whether it's dark (light parts take the ink). Asked again when the scheme changes. */
  colors: () => { ink: Rgba; gold: Rgba; dark: boolean };
  /** The shimmer's reach, CSS px. */
  radius?: number;
  /** In the picture's own colours: its inks (2 to 8, 0 to 1), the first the
   *  paper; and a breeze through it, `wind` of the picture's width at its
   *  top, nothing at its foot. (Contrast, mist, lift and `light` are the one
   *  ink's: they're not used.) */
  colour?: {
    palette: readonly Rgba[];
    wind?: number;
    /** In the dark, the paper as a night sky in this colour (dithered, thickest at the top) rather than the bare page. */
    night?: Rgba;
  };
}

const VERTEX = `
attribute vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform sampler2D u_image;
uniform sampler2D u_noise;
uniform vec2 u_grid;      // columns, rows
uniform vec4 u_crop;      // the picture's uv: crop.xy + (0..1) * crop.zw
uniform float u_time;
uniform float u_coarse;   // 1 at full detail; 16, 8, 4, 2 while it resolves
uniform vec2 u_levels;    // the picture's darkest and lightest tones
uniform float u_contrast;
uniform float u_dark;
uniform vec4 u_ink;
uniform vec4 u_gold;
uniform float u_fade;
uniform float u_calm;     // how far down the dots thin out toward the top (0 to 1)
uniform float u_mist;
uniform float u_lift;     // in the light: the tones lifted toward the paper (0 to 1)
uniform float u_half;     // the middle tone's strength, as a share of the ink
uniform float u_sharpen;  // how much each cell's set against its neighbours
uniform vec3 u_pointer;   // cell x, cell y from the top, strength 0..1
uniform float u_radius;   // in cells
uniform float u_colour;   // 1: in the picture's own colours (below); 0: in the one ink
uniform vec3 u_palette[8];// those colours, the paper first
uniform float u_count;    // how many of them there are
uniform float u_wind;     // how far the breeze bends it at the top, of the picture's width
uniform vec2 u_texel;     // a pixel of the picture, in uv
uniform vec4 u_night;     // in the dark, the paper's night sky (alpha 0: none)

float lum(vec4 c) { return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}
// dithercn's blue noise: rank / 256, half a step in
float threshold(vec2 cell) { return (texture2D(u_noise, (mod(cell, 64.0) + 0.5) / 64.0).r * 255.0 + 0.5) / 256.0; }

void main() {
  // this (coarse) cell, counted from the top left
  vec2 cell = floor(vec2(gl_FragCoord.x, u_grid.y - gl_FragCoord.y) / u_coarse);
  vec2 centre = (cell + 0.5) * u_coarse;
  vec2 at = centre / u_grid;
  vec4 c = vec4(0.0);

  if (u_colour > 0.5) {
    // a breeze from the left, in gusts: the picture bends from its foot, so
    // the grass's roots stay put and its tips and the flowers' heads sway
    vec2 uv = u_crop.xy + at * u_crop.zw;
    float gust = 0.6 + 0.4 * sin(u_time * 0.29 + 0.8);
    float wave = 0.6 * sin(u_time * 1.25 - at.x * 4.0) + 0.4 * sin(u_time * 0.71 - at.x * 9.0 + 1.7);
    uv.x += u_wind * gust * wave * (1.0 - uv.y);
    // its colour, softened over a couple of the picture's pixels each way
    // (so the grain's the screen's, not the picture's own speckle, which
    // would sit still under it as it sways)
    vec2 o = u_texel * 1.6;
    vec4 s = texture2D(u_image, uv) * 0.2
      + (texture2D(u_image, uv + vec2(o.x, 0.0)) + texture2D(u_image, uv - vec2(o.x, 0.0))
      + texture2D(u_image, uv + vec2(0.0, o.y)) + texture2D(u_image, uv - vec2(0.0, o.y))) * 0.12
      + (texture2D(u_image, uv + o) + texture2D(u_image, uv - o)
      + texture2D(u_image, uv + vec2(o.x, -o.y)) + texture2D(u_image, uv + vec2(-o.x, o.y))) * 0.08;
    // which two of its inks this is a mix of, and how much of the second:
    // an airbrush lays one over another (the red on the paper, the green
    // over the yellow), so of every pair, the one whose blend comes closest
    // to this colour, and how far along from the first to the second it is
    // (the nearest single colour would get it wrong: a pale red is nearer
    // the yellow than the red)
    float best = 1e9;
    vec3 inkA = u_palette[0];
    vec3 inkB = u_palette[0];
    float indexA = 0.0;
    float indexB = 0.0;
    float along = 0.0;
    for (int i = 0; i < 8; i++) {
      if (float(i) >= u_count) break;
      for (int j = 1; j < 8; j++) {
        if (j <= i) continue;
        if (float(j) >= u_count) break;
        vec3 from = u_palette[i];
        vec3 span = u_palette[j] - from;
        float t = clamp(dot(s.rgb - from, span) / max(dot(span, span), 1e-5), 0.0, 1.0);
        vec3 miss = s.rgb - (from + span * t);
        float e = dot(miss, miss);
        if (e < best) {
          best = e;
          inkA = from; inkB = u_palette[j];
          indexA = float(i); indexB = float(j);
          along = t;
        }
      }
    }
    // and so which this cell takes: the second as often as it's that far
    // along, a touch firmer than that, so the middles of things fill in and
    // their edges stay a speckle
    bool far = threshold(cell) < clamp((along - 0.5) * 1.35 + 0.5, 0.0, 1.0);
    float pick = far ? indexB : indexA;
    // (the paper is the page itself)
    c = pick < 0.5 ? vec4(0.0) : vec4(far ? inkB : inkA, s.a);
    // in the dark, the paper's a night sky rather than nothing: dusk blue,
    // thickest at the top and thinning down to the grass
    if (pick < 0.5 && u_night.a > 0.0) {
      float sky = mix(0.8, 0.12, smoothstep(0.0, 1.0, at.y));
      if (threshold(cell + vec2(23.0, 11.0)) < sky) c = u_night;
    }
  } else {
  // the angels float, very gently: a few pixels up and down, side to side
  vec2 sway = vec2(sin(u_time * 0.13) * 0.006, sin(u_time * 0.21 + 1.3) * 0.012);
  vec2 uv = u_crop.xy + (at + sway) * u_crop.zw;
  vec4 colour = texture2D(u_image, uv);

  // its tone: sharpened a little against its neighbours, stretched to the
  // picture's range (a little short of each end), then the contrast
  vec2 next = u_crop.zw / u_grid * u_coarse;
  float l = lum(colour);
  float around = (lum(texture2D(u_image, uv + vec2(next.x, 0.0))) + lum(texture2D(u_image, uv - vec2(next.x, 0.0)))
    + lum(texture2D(u_image, uv + vec2(0.0, next.y))) + lum(texture2D(u_image, uv - vec2(0.0, next.y)))) * 0.25;
  l += u_sharpen * (l - around);
  float t = clamp((l - u_levels.x) / max(u_levels.y - u_levels.x, 0.1), 0.0, 1.0);
  t = clamp((0.04 + t * 0.92 - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  t = mix(t, 1.0, u_lift);

  // the mist, drifting to the right and changing shape as it goes: light
  // passing over the fresco
  vec2 p = vec2(at.x * u_grid.x / u_grid.y, at.y) * 1.5;
  float m = fbm(p + vec2(u_time * 0.08, u_time * 0.015) + 0.6 * vec2(fbm(p * 0.7 - u_time * 0.03), 0.0));
  // (it thins the light parts, the sky and clouds, more than the dark: the
  // angels' forms stay)
  t = mix(t, 1.0, u_mist * smoothstep(0.42, 0.78, m) * (0.25 + 0.75 * t));

  // three tones on the blue-noise screen: 0 dark, 1 middle, 2 light
  float level = min(floor(t * 2.0 + threshold(cell)), 2.0);
  // in light: dark is ink; in the dark: light is
  float ink = u_dark > 0.5 ? level : 2.0 - level;
  c = ink > 1.5 ? u_ink : (ink > 0.5 ? vec4(u_ink.rgb, u_ink.a * u_half) : vec4(0.0));
  c.a *= colour.a;
  }

  // dissolving toward the foot: fewer dots, and fainter ones (the name sits
  // down here, and words want clear ground)
  if (at.y > u_fade) {
    float keep = pow(1.0 - (at.y - u_fade) / (1.0 - u_fade), 1.3);
    if (keep <= threshold(cell + vec2(17.0, 29.0))) c = vec4(0.0);
    float k = mix(1.0, 0.3, smoothstep(u_fade, 1.0, at.y));
    c = u_colour > 0.5 ? vec4(c.rgb, c.a * k) : c * k;
  }
  // and thinning toward the top, where there's a line of words (where he
  // is, the time, the way home): only a few faint dots right behind them
  if (at.y < u_calm) {
    float k = at.y / u_calm;
    float keep = 0.06 + 0.94 * pow(k, 2.2);
    if (keep <= threshold(cell + vec2(41.0, 7.0))) c = vec4(0.0);
    float f = mix(0.55, 1.0, k);
    c = u_colour > 0.5 ? vec4(c.rgb, c.a * f) : c * f;
  }

  // a few inked dots at the pointer shimmer, off and on, some in gilt
  if (u_pointer.z > 0.0 && c.a > 0.0) {
    float d = distance(centre, u_pointer.xy) / u_radius;
    if (d < 1.0) {
      float tick = floor(u_time * 9.0);
      if (hash(cell + tick * 13.1) < 0.22 * (1.0 - d) * u_pointer.z) {
        c = hash(cell * 1.7 + tick) < 0.3 ? u_gold : vec4(0.0);
      }
    }
  }
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}
`;

const RESOLVE_STEPS = [16, 8, 4, 2, 1];
const RESOLVE_INTERVAL = 70;
const FRAME = 1000 / 30;

const compile = (gl: WebGLRenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[dither] shader failed to compile', gl.getShaderInfoLog(shader));
    return null;
  }
  return shader;
};

/** The picture's darkest and lightest tones (its 0.5th and 99.5th percentiles), from a small copy. */
const toneRange = (image: HTMLImageElement): [number, number] => {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = Math.max(1, Math.round((240 * image.naturalHeight) / image.naturalWidth));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return [0, 1];
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const histogram = new Uint32Array(256);
  let total = 0;
  for (let o = 0; o < data.length; o += 4) {
    if ((data[o + 3] ?? 0) < 128) continue;
    histogram[Math.round(0.2126 * (data[o] ?? 0) + 0.7152 * (data[o + 1] ?? 0) + 0.0722 * (data[o + 2] ?? 0))] += 1;
    total += 1;
  }
  const edge = total * 0.005;
  let low = 0;
  for (let seen = 0; low < 255 && seen + (histogram[low] ?? 0) <= edge; low += 1) seen += histogram[low] ?? 0;
  let high = 255;
  for (let seen = 0; high > low && seen + (histogram[high] ?? 0) <= edge; high -= 1) seen += histogram[high] ?? 0;
  return [low / 255, high / 255];
};

export const mountLiveDither = (box: HTMLElement, canvas: HTMLCanvasElement, options: LiveDitherOptions) => {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false, alpha: true });
  if (!gl) return null;
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram()!;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  // one triangle over the whole canvas
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    image: u('u_image'), noise: u('u_noise'), grid: u('u_grid'), crop: u('u_crop'), time: u('u_time'), coarse: u('u_coarse'),
    levels: u('u_levels'), contrast: u('u_contrast'), dark: u('u_dark'), ink: u('u_ink'), gold: u('u_gold'), fade: u('u_fade'),
    calm: u('u_calm'), mist: u('u_mist'), lift: u('u_lift'), pointer: u('u_pointer'), radius: u('u_radius'),
    half: u('u_half'), sharpen: u('u_sharpen'),
    colour: u('u_colour'), palette: u('u_palette'), count: u('u_count'), wind: u('u_wind'), texel: u('u_texel'), night: u('u_night'),
  };

  // the blue-noise screen, as a 64 x 64 texture of ranks
  const noise = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, noise);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 64, 64, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, BLUE_NOISE_64.ranks);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.uniform1i(uniforms.noise, 1);
  gl.uniform1i(uniforms.image, 0);
  gl.uniform1f(uniforms.coarse, 1);
  gl.uniform3f(uniforms.pointer, 0, 0, 0);
  gl.uniform1f(uniforms.colour, options.colour ? 1 : 0);
  gl.uniform1f(uniforms.wind, options.colour?.wind ?? 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  let image: HTMLImageElement | null = null;
  let columns = 0;
  let rows = 0;
  let cell = options.cell;
  let visible = true;
  let frame = 0;
  let drawn = 0;
  let coarse = 1;
  let timer = 0;
  let stopped = false;
  const start = performance.now();
  // (with reduced motion, the mist where it is a few seconds in: a finished frame)
  const STILL = 6;
  let pointer = { x: 0, y: 0, at: -Infinity };
  // (how far down the dots thin out toward the top, CSS px: the scheme's own)
  let calm = options.calm ?? 0;

  const setColours = () => {
    const { ink, gold, dark } = options.colors();
    // (the dark keeps the picture's own settings; the light takes its own where it has them)
    const own = dark ? {} : (options.light ?? {});
    gl.uniform4f(uniforms.ink, ...ink);
    gl.uniform4f(uniforms.gold, ...gold);
    gl.uniform1f(uniforms.dark, dark ? 1 : 0);
    gl.uniform1f(uniforms.lift, dark ? 0 : (options.lift ?? 0));
    gl.uniform1f(uniforms.contrast, own.contrast ?? options.contrast ?? 1.15);
    gl.uniform1f(uniforms.mist, own.mist ?? options.mist ?? 0.5);
    gl.uniform1f(uniforms.half, own.half ?? 0.42);
    gl.uniform1f(uniforms.sharpen, own.sharpen ?? 0.5);
    gl.uniform1f(uniforms.fade, own.fade ?? options.fade ?? 1);
    gl.uniform4f(uniforms.night, ...(dark && options.colour?.night ? options.colour.night : ([0, 0, 0, 0] as const)));
    calm = own.calm ?? options.calm ?? 0;
    if (rows) gl.uniform1f(uniforms.calm, calm / (rows * cell));
  };

  // the grid: one canvas pixel a cell (a whole number of device pixels, so it stays crisp)
  const layout = () => {
    if (!image) return false;
    const { width, height } = box.getBoundingClientRect();
    if (width < 1 || height < 1) return false;
    const ratio = devicePixelRatio || 1;
    const scale = Math.max(1, Math.round(options.cell * ratio));
    cell = scale / ratio;
    columns = Math.ceil(width / cell);
    rows = Math.ceil(height / cell);
    canvas.width = columns;
    canvas.height = rows;
    canvas.style.width = `${columns * cell}px`;
    canvas.style.height = `${rows * cell}px`;
    gl.viewport(0, 0, columns, rows);
    gl.uniform2f(uniforms.grid, columns, rows);
    gl.uniform1f(uniforms.radius, (options.radius ?? 26) / cell);
    gl.uniform1f(uniforms.calm, calm / (rows * cell));
    // cover, around the focus
    const [fx, fy] = options.focus?.() ?? [0.5, 0.5];
    const want = columns / rows;
    const have = image.naturalWidth / image.naturalHeight;
    const crop = have > want ? [(1 - want / have) * fx, 0, want / have, 1] : [0, (1 - have / want) * fy, 1, have / want];
    gl.uniform4f(uniforms.crop, crop[0]!, crop[1]!, crop[2]!, crop[3]!);
    return true;
  };

  const render = (now: number) => {
    const moving = !reduced.matches;
    gl.uniform1f(uniforms.time, moving ? (now - start) / 1000 : STILL);
    // the shimmer fades out a moment after the pointer stops
    const strength = moving ? Math.max(0, 1 - (now - pointer.at) / 350) : 0;
    gl.uniform3f(uniforms.pointer, pointer.x / cell, pointer.y / cell, strength);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.dataset.painted = '';
    drawn = now;
  };

  const loop = (now: number) => {
    frame = 0;
    if (stopped || !visible || document.hidden || reduced.matches) return;
    if (now - drawn >= FRAME - 2) render(now);
    frame = requestAnimationFrame(loop);
  };
  const wake = () => {
    if (!image || stopped) return;
    if (reduced.matches) render(performance.now());
    else frame ||= requestAnimationFrame(loop);
  };

  // coarse to fine, the first time (dithercn's resolve)
  const resolve = () => {
    const steps = reduced.matches || document.hidden ? [1] : RESOLVE_STEPS;
    let index = 0;
    const next = () => {
      coarse = steps[index] ?? 1;
      gl.uniform1f(uniforms.coarse, coarse);
      render(performance.now());
      index += 1;
      if (index < steps.length) timer = window.setTimeout(next, RESOLVE_INTERVAL);
      else wake();
    };
    next();
  };

  const img = new Image();
  img.decoding = 'async';
  const loaded = () => {
    if (stopped || image) return;
    image = img;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const [low, high] = toneRange(img);
    gl.uniform2f(uniforms.levels, low, high);
    gl.uniform2f(uniforms.texel, 1 / img.naturalWidth, 1 / img.naturalHeight);
    if (options.colour) {
      const palette = options.colour.palette.slice(0, 8);
      const flat = new Float32Array(24);
      palette.forEach(([r, g, b], i) => flat.set([r, g, b], i * 3));
      gl.uniform3fv(uniforms.palette, flat);
      gl.uniform1f(uniforms.count, palette.length);
    }
    setColours();
    if (layout()) resolve();
    box.dataset.state = 'ready';
  };
  img.addEventListener('load', loaded, { once: true });
  img.addEventListener('error', () => (box.dataset.state = 'error'), { once: true });
  img.src = options.src;
  if (img.complete && img.naturalWidth) loaded();

  const resize = new ResizeObserver(() => {
    if (layout()) render(performance.now());
  });
  resize.observe(box);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible) wake();
  });
  seen.observe(box);
  const onScheme = () => {
    setColours();
    render(performance.now());
  };
  scheme.addEventListener('change', onScheme);
  // (and when a page's own light/dark switch says so)
  document.addEventListener('themechange', onScheme);
  const onVisibility = () => !document.hidden && wake();
  document.addEventListener('visibilitychange', onVisibility);
  reduced.addEventListener('change', wake);

  return {
    /** The pointer, in CSS px from the box's top left: a few dots there shimmer. */
    point(x: number, y: number) {
      pointer = { x, y, at: performance.now() };
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      resize.disconnect();
      seen.disconnect();
      scheme.removeEventListener('change', onScheme);
      document.removeEventListener('themechange', onScheme);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', wake);
    },
  };
};
