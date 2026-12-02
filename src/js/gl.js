// WebGL2 compositor for the live preview. Pass 1 draws the film track (two
// layers for transitions, each with its own 3D LUT, blurred-background fill),
// pass 2 draws overlay clips (B-roll, picture in picture) on top, and the final
// pass adds film grain. Transition math mirrors FFmpeg's xfade.

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const BASE_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
out vec4 o;
uniform sampler2D texA;
uniform sampler2D texB;
uniform sampler3D lutA;
uniform sampler3D lutB;
uniform float lutSizeA;
uniform float lutSizeB;
uniform float useLutA;
uniform float useLutB;
uniform vec4 rectA;
uniform vec4 rectB;
uniform vec4 bgA;
uniform vec4 bgB;
uniform float blurA;
uniform float blurB;
uniform float hasA;
uniform float hasB;
uniform int ttype;
uniform float progress;
uniform vec2 res;

vec3 lookA(vec3 c) { float n = lutSizeA; return texture(lutA, clamp(c, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb; }
vec3 lookB(vec3 c) { float n = lutSizeB; return texture(lutB, clamp(c, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb; }
vec3 raw(sampler2D t, vec4 r, vec4 bg, float blur, float has, vec2 p) {
  if (has < 0.5) return vec3(0.0);
  vec2 s = (p - r.xy) / r.zw;
  if (s.x >= 0.0 && s.y >= 0.0 && s.x <= 1.0 && s.y <= 1.0) return texture(t, s).rgb;
  if (blur > 0.0) {
    vec2 b = (p - bg.xy) / bg.zw;
    return textureLod(t, clamp(b, 0.0, 1.0), blur).rgb * 0.72;
  }
  return vec3(0.0);
}
vec3 A(vec2 p) { vec3 c = raw(texA, rectA, bgA, blurA, hasA, p); return useLutA > 0.5 ? lookA(c) : c; }
vec3 B(vec2 p) { vec3 c = raw(texB, rectB, bgB, blurB, hasB, p); return useLutB > 0.5 ? lookB(c) : c; }
float sstep(float e0, float e1, float x) { float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec3 xm(vec3 a, vec3 b, float m) { return a * m + b * (1.0 - m); }

void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y);
  float q = 1.0 - progress;
  vec3 c;
  if (ttype == 0 || hasB < 0.5) {
    c = A(p);
  } else if (ttype == 1) {
    c = xm(A(p), B(p), q);
  } else if (ttype == 2 || ttype == 3) {
    vec3 bg = ttype == 2 ? vec3(0.0) : vec3(1.0);
    c = xm(xm(A(p), bg, sstep(0.8, 0.0, q)), xm(bg, B(p), sstep(0.2, 1.0, q)), q);
  } else if (ttype == 4) {
    c = p.x > q ? B(p) : A(p);
  } else if (ttype == 5) {
    float zx = p.x - q;
    c = zx >= 0.0 ? B(vec2(zx, p.y)) : A(vec2(zx + 1.0, p.y));
  } else {
    vec2 px = p * res;
    vec2 h = res * 0.5;
    float z = length(h);
    float pp = (q - 0.5) * 3.0;
    float sm = clamp(length(px - h) / z + pp, 0.0, 1.0);
    c = xm(A(p), B(p), sm);
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const QUAD_VS = `#version 300 es
in vec2 p;
uniform vec4 outer;
out vec2 fp;
void main() {
  vec2 t = p * 0.5 + 0.5;
  fp = outer.xy + vec2(t.x, 1.0 - t.y) * outer.zw;
  vec2 clip = vec2(fp.x * 2.0 - 1.0, 1.0 - fp.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}`;

const QUAD_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 fp;
out vec4 o;
uniform sampler2D tex;
uniform sampler3D lut;
uniform float lutSize;
uniform float useLut;
uniform vec4 inner;
uniform vec4 edge;
uniform float opacity;
void main() {
  vec2 s = (fp - inner.xy) / inner.zw;
  vec4 c;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
    c = edge;
  } else {
    vec3 v = texture(tex, s).rgb;
    if (useLut > 0.5) { float n = lutSize; v = texture(lut, clamp(v, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb; }
    c = vec4(v, 1.0);
  }
  o = vec4(c.rgb, c.a * opacity);
}`;

const FINAL_FS = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D src;
uniform float grain;
uniform float seed;
uniform vec2 res;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32 + seed); return fract(p.x * p.y); }
void main() {
  vec3 c = texture(src, uv).rgb;
  if (grain > 0.0) c += (hash(floor(uv * res) + seed * 17.0) - 0.5) * grain;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const TTYPE = { none: 0, fade: 1, black: 2, white: 3, wipe: 4, slide: 5, circle: 6 };

export class Compositor {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    this.gl = gl;
    if (!gl) return;
    this.base = this.program(VS, BASE_FS);
    this.quad = this.program(QUAD_VS, QUAD_FS);
    this.final = this.program(VS, FINAL_FS);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const prog of [this.base, this.quad, this.final]) {
      const loc = gl.getAttribLocation(prog.p, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
    this.textures = new Map();
    this.luts = new Map();
    this.identity = this.makeLut({ size: 2, data: identityData() });
    this.fbo = null;
  }

  get ok() {
    return !!this.gl;
  }

  program(vs, fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = new Proxy({}, { get: (cache, name) => (name in cache ? cache[name] : (cache[name] = gl.getUniformLocation(p, name))) });
    return { p, u };
  }

  // ------------------------------------------------------------ LUTs
  makeLut(lut) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.FLOAT, lut.data);
    return { tex, size: lut.size };
  }
  /** Get (or bake and cache) a LUT texture. bake() returns {size, data}. */
  lut(key, bake) {
    if (!this.gl || !key) return null;
    let l = this.luts.get(key);
    if (!l) {
      l = this.makeLut(bake());
      this.luts.set(key, l);
      if (this.luts.size > 48) {
        const first = this.luts.keys().next().value;
        this.gl.deleteTexture(this.luts.get(first).tex);
        this.luts.delete(first);
      }
    }
    l.used = performance.now();
    return l;
  }
  clearLuts() {
    if (!this.gl) return;
    for (const l of this.luts.values()) this.gl.deleteTexture(l.tex);
    this.luts.clear();
  }

  // ------------------------------------------------------------ textures
  texture(slot) {
    const gl = this.gl;
    let t = this.textures.get(slot);
    if (!t) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      t = { tex, w: 1, h: 1, mip: false };
      this.textures.set(slot, t);
    }
    return t;
  }
  upload(slot, source, mip = false) {
    const gl = this.gl;
    if (!gl || !source) return false;
    if (source instanceof HTMLVideoElement && source.readyState < 2) return false;
    const t = this.texture(slot);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return false;
    }
    t.w = source.videoWidth || source.naturalWidth || source.width || 1;
    t.h = source.videoHeight || source.naturalHeight || source.height || 1;
    if (mip) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else if (t.mip) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    t.mip = mip;
    return true;
  }

  resize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (!this.gl) return;
    if (!this.fbo || this.fbo.w !== w || this.fbo.h !== h) {
      const gl = this.gl;
      if (this.fbo) {
        gl.deleteFramebuffer(this.fbo.fb);
        gl.deleteTexture(this.fbo.tex);
      }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.fbo = { fb, tex, w, h };
    }
  }

  /**
   * a/b: { source, rect:[x,y,w,h], lut, blur:{rect, lod} | null, keep }
   * overlays: [{ source, slot, outer, inner, edge:[r,g,b,a], opacity, lut }]
   */
  render({ a, b, ttype = 'none', progress = 0, overlays = [], grain = 0, seed = 0 }) {
    const gl = this.gl;
    if (!gl) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!this.fbo) this.resize(W, H);
    gl.bindVertexArray(this.vao);

    // ---- pass 1: film track into the framebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.fb);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    const P = this.base;
    gl.useProgram(P.p);
    const hasA = a && a.source ? this.upload('a', a.source, !!a.blur) || a.keep : false;
    const hasB = b && b.source ? this.upload('b', b.source, !!b.blur) || b.keep : false;
    const bind2d = (unit, slot) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.texture(slot).tex);
    };
    const bind3d = (unit, l) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_3D, (l || this.identity).tex);
    };
    bind2d(0, 'a');
    bind2d(1, 'b');
    bind3d(2, a?.lut);
    bind3d(3, b?.lut);
    gl.uniform1i(P.u.texA, 0);
    gl.uniform1i(P.u.texB, 1);
    gl.uniform1i(P.u.lutA, 2);
    gl.uniform1i(P.u.lutB, 3);
    gl.uniform1f(P.u.lutSizeA, (a?.lut || this.identity).size);
    gl.uniform1f(P.u.lutSizeB, (b?.lut || this.identity).size);
    gl.uniform1f(P.u.useLutA, a?.lut ? 1 : 0);
    gl.uniform1f(P.u.useLutB, b?.lut ? 1 : 0);
    gl.uniform4fv(P.u.rectA, a ? a.rect : [0, 0, 1, 1]);
    gl.uniform4fv(P.u.rectB, b ? b.rect : [0, 0, 1, 1]);
    gl.uniform4fv(P.u.bgA, a?.blur ? a.blur.rect : [0, 0, 1, 1]);
    gl.uniform4fv(P.u.bgB, b?.blur ? b.blur.rect : [0, 0, 1, 1]);
    gl.uniform1f(P.u.blurA, a?.blur ? a.blur.lod : 0);
    gl.uniform1f(P.u.blurB, b?.blur ? b.blur.lod : 0);
    gl.uniform1f(P.u.hasA, hasA ? 1 : 0);
    gl.uniform1f(P.u.hasB, hasB ? 1 : 0);
    gl.uniform1i(P.u.ttype, TTYPE[ttype] ?? 0);
    gl.uniform1f(P.u.progress, progress);
    gl.uniform2f(P.u.res, W, H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ---- pass 2: overlays
    if (overlays.length) {
      const Q = this.quad;
      gl.useProgram(Q.p);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      overlays.forEach((o, i) => {
        const slot = o.slot || `o${i}`;
        if (!o.source) return;
        if (!this.upload(slot, o.source) && !o.keep) return;
        bind2d(0, slot);
        bind3d(2, o.lut);
        gl.uniform1i(Q.u.tex, 0);
        gl.uniform1i(Q.u.lut, 2);
        gl.uniform1f(Q.u.lutSize, (o.lut || this.identity).size);
        gl.uniform1f(Q.u.useLut, o.lut ? 1 : 0);
        gl.uniform4fv(Q.u.outer, o.outer);
        gl.uniform4fv(Q.u.inner, o.inner);
        gl.uniform4fv(Q.u.edge, o.edge || [0, 0, 0, 0]);
        gl.uniform1f(Q.u.opacity, o.opacity ?? 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      });
      gl.disable(gl.BLEND);
    }

    // ---- final: to screen with grain
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    const F = this.final;
    gl.useProgram(F.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.tex);
    gl.uniform1i(F.u.src, 0);
    gl.uniform1f(F.u.grain, grain);
    gl.uniform1f(F.u.seed, seed);
    gl.uniform2f(F.u.res, W, H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

function identityData() {
  const d = new Float32Array(2 * 2 * 2 * 4);
  let i = 0;
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) d.set([r, g, b, 1], (i++) * 4);
  return d;
}

/**
 * Placement of a source inside the frame (normalized, top-left), matching
 * render-plan framingChain: fill/fit with reframe position (x, y) and zoom.
 */
export function placeRect(srcW, srcH, outW, outH, fit, frame) {
  if (!srcW || !srcH) return [0, 0, 1, 1];
  const zoom = Math.max(0.2, frame?.zoom || 1);
  const fx = frame?.x ?? 0.5;
  const fy = frame?.y ?? 0.5;
  const s = (fit === 'fill' ? Math.max(outW / srcW, outH / srcH) : Math.min(outW / srcW, outH / srcH)) * zoom;
  const w = (srcW * s) / outW;
  const h = (srcH * s) / outH;
  return [(1 - w) * fx, (1 - h) * fy, w, h];
}

/** Ken Burns window: zoom z and center (cx, cy) at progress p. */
export function motionWindow(motion, p) {
  if (!motion || !motion.type || motion.type === 'none') return null;
  const a = Math.max(0.02, Math.min(0.6, motion.amount || 0.15));
  const off = (1 - 1 / (1 + a)) / 2;
  let z = 1 + a;
  let cx = 0.5;
  let cy = 0.5;
  switch (motion.type) {
    case 'in':
      z = 1 + a * p;
      break;
    case 'out':
      z = 1 + a * (1 - p);
      break;
    case 'left':
      cx = 0.5 + off - 2 * off * p;
      break;
    case 'right':
      cx = 0.5 - off + 2 * off * p;
      break;
    case 'up':
      cy = 0.5 + off - 2 * off * p;
      break;
    case 'down':
      cy = 0.5 - off + 2 * off * p;
      break;
    default:
      return null;
  }
  return { z, cx, cy };
}

/** Apply a motion window to a normalized rect. */
export function applyWindow(rect, win) {
  if (!win) return rect;
  const x0 = win.cx - 0.5 / win.z;
  const y0 = win.cy - 0.5 / win.z;
  return [(rect[0] - x0) * win.z, (rect[1] - y0) * win.z, rect[2] * win.z, rect[3] * win.z];
}
