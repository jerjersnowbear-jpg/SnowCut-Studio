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
uniform float fxBlur;
uniform float fxShift;

vec3 comp(vec2 p) {
  float q = 1.0 - progress;
  if (ttype == 0 || hasB < 0.5) return A(p);
  if (ttype == 1) return xm(A(p), B(p), q);
  if (ttype == 2 || ttype == 3) {
    vec3 bg = ttype == 2 ? vec3(0.0) : vec3(1.0);
    return xm(xm(A(p), bg, sstep(0.8, 0.0, q)), xm(bg, B(p), sstep(0.2, 1.0, q)), q);
  }
  if (ttype == 4) return p.x > q ? B(p) : A(p);
  if (ttype == 5 || ttype == 9) {
    float zx = p.x - q;
    return zx >= 0.0 ? B(vec2(zx, p.y)) : A(vec2(zx + 1.0, p.y));
  }
  if (ttype == 7) {
    float zf = sstep(0.5, 1.0, q);
    vec3 zv = A(0.5 + (p - 0.5) * zf);
    return xm(zv, B(p), sstep(0.0, 0.5, q));
  }
  if (ttype == 8) {
    float d = min(q, 1.0 - q);
    float dist = ceil(d * 50.0) / 50.0;
    vec2 px = p * res;
    if (dist > 0.0) {
      float sq = 2.0 * dist * min(res.x, res.y) / 20.0;
      px = min((floor(px / sq) + 0.5) * sq, res - 1.0);
    }
    vec2 s = px / res;
    return xm(A(s), B(s), q);
  }
  vec2 px = p * res;
  vec2 h = res * 0.5;
  float z = length(h);
  float pp = (q - 0.5) * 3.0;
  float sm = clamp(length(px - h) / z + pp, 0.0, 1.0);
  return xm(A(p), B(p), sm);
}

void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y);
  vec3 c;
  if (fxBlur > 0.0) {
    // horizontal motion blur for whip pans (gaussian, sigma in pixels)
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = -6; i <= 6; i++) {
      float off = float(i) * fxBlur * 0.5;
      float w = exp(-0.5 * (off * off) / (fxBlur * fxBlur));
      acc += comp(vec2(clamp(p.x + off / res.x, 0.0, 1.0), p.y)) * w;
      wsum += w;
    }
    c = acc / wsum;
  } else {
    c = comp(p);
  }
  if (fxShift > 0.0) {
    float d = fxShift / res.x;
    c = vec3(comp(vec2(min(1.0, p.x + d), p.y)).r, c.g, comp(vec2(max(0.0, p.x - d), p.y)).b);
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
uniform sampler2D maskTex;
uniform sampler3D lut;
uniform float lutSize;
uniform float useLut;
uniform vec4 inner;
uniform vec4 edge;
uniform float opacity;
uniform float keyOn;
uniform vec3 keyColor;
uniform float keySim;
uniform float keyBlend;
uniform int spill;
uniform float keyFirst;
uniform int maskMode;
uniform int blendMode;
uniform sampler2D backTex;
vec3 grade(vec3 v) { float n = lutSize; return texture(lut, clamp(v, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb; }
// Same math as FFmpeg colorkey and despill.
float keyAlpha(vec3 v) {
  vec3 d = (v - keyColor);
  float diff = sqrt(dot(d, d) / 3.0);
  return keyBlend > 0.0001 ? clamp((diff - keySim) / keyBlend, 0.0, 1.0) : (diff > keySim ? 1.0 : 0.0);
}
vec3 despill(vec3 v) {
  if (spill == 1) { float m = max(v.g - (v.r * 0.5 + v.b * 0.5), 0.0); v.g -= m; }
  if (spill == 2) { float m = max(v.b - (v.r * 0.5 + v.g * 0.5), 0.0); v.b -= m; }
  return max(v, 0.0);
}
void main() {
  vec2 s = (fp - inner.xy) / inner.zw;
  vec4 c;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
    c = edge;
  } else {
    vec4 t = texture(tex, s);
    vec3 v = t.rgb;
    float a = t.a;
    if (keyOn > 0.5 && keyFirst > 0.5) { a = keyAlpha(v); v = despill(v); }
    if (useLut > 0.5) v = grade(v);
    if (keyOn > 0.5 && keyFirst < 0.5) { a = keyAlpha(v); v = despill(v); }
    c = vec4(v, a);
  }
  if (maskMode == 1) c.a *= texture(maskTex, clamp(s, 0.0, 1.0)).r;
  if (maskMode == 2) c.a *= texture(maskTex, fp).r;
  if(blendMode>0){
    vec3 d=texture(backTex,vec2(fp.x,1.0-fp.y)).rgb;
    vec3 b=c.rgb;
    if(blendMode==1)b=d*c.rgb;
    else if(blendMode==2)b=1.0-(1.0-d)*(1.0-c.rgb);
    else if(blendMode==3)b=mix(2.0*d*c.rgb,1.0-2.0*(1.0-d)*(1.0-c.rgb),step(vec3(0.5),d));
    else if(blendMode==4)b=mix(d-(1.0-2.0*c.rgb)*d*(1.0-d),d+(2.0*c.rgb-1.0)*(sqrt(max(d,vec3(0.0)))-d),step(vec3(0.5),c.rgb));
    else if(blendMode==5)b=abs(d-c.rgb);
    c.rgb=clamp(b,0.0,1.0);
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
uniform int nreg;
uniform vec4 reg[8];
uniform vec4 regp[8];
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32 + seed); return fract(p.x * p.y); }
vec3 blurAt(vec2 u, float sigma) {
  float lod = max(0.0, log2(max(1.0, sigma * 0.5)));
  vec3 acc = vec3(0.0);
  float ws = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 off = vec2(float(x), float(y)) * sigma * 0.6;
    float w = exp(-0.5 * dot(off, off) / (sigma * sigma));
    acc += textureLod(src, u + off / res, lod).rgb * w;
    ws += w;
  }
  return acc / ws;
}
void main() {
  vec3 c = texture(src, uv).rgb;
  vec2 tl = vec2(uv.x, 1.0 - uv.y);
  for (int i = 0; i < 8; i++) {
    if (i >= nreg) break;
    vec4 r = reg[i];
    vec4 q = regp[i];
    vec2 l = (tl - r.xy) / r.zw;
    if (l.x < 0.0 || l.y < 0.0 || l.x > 1.0 || l.y > 1.0) continue;
    float a = 1.0;
    if (q.z > 0.5) a = clamp((1.0 - length((l - 0.5) * 2.0)) * 8.0, 0.0, 1.0);
    vec3 fx;
    if (q.x < 0.5) fx = blurAt(uv, q.y * min(res.x, res.y));
    else if (q.x < 1.5) {
      vec2 n = vec2(q.y, q.w);
      vec2 cell = (floor(l * n) + 0.5) / n;
      vec2 ctl = r.xy + cell * r.zw;
      float bs = r.z * res.x / n.x;
      fx = textureLod(src, vec2(ctl.x, 1.0 - ctl.y), max(0.0, log2(bs))).rgb;
    } else fx = vec3(0.0);
    c = mix(c, fx, a);
  }
  if (grain > 0.0) c += (hash(floor(uv * res) + seed * 17.0) - 0.5) * grain;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const TTYPE = { none: 0, fade: 1, black: 2, white: 3, wipe: 4, slide: 5, circle: 6, zoom: 7, glitch: 8, whip: 9, leak: 1, burn: 1 };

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
  render({ a, b, ttype = 'none', progress = 0, overlays = [], grain = 0, seed = 0, fx = null, regions = [] }) {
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
    gl.uniform1f(P.u.fxBlur, fx?.blur || 0);
    gl.uniform1f(P.u.fxShift, fx?.shift || 0);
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
        // upload the mask first: upload() uses texture unit 0
        let maskMode = 0;
        if (o.mask && o.mask.source) {
          const ms = `${slot}_mask`;
          const mt = this.texture(ms);
          if (mt.src !== o.mask.source || o.mask.dirty) {
            this.upload(ms, o.mask.source);
            mt.src = o.mask.source;
          }
          bind2d(1, ms);
          maskMode = o.mask.mode === 'frame' ? 2 : 1;
        }
        bind2d(0, slot);
        bind3d(2, o.lut);
        gl.uniform1i(Q.u.tex, 0);
        gl.uniform1i(Q.u.lut, 2);
        gl.uniform1i(Q.u.maskTex, 1);
        gl.uniform1i(Q.u.maskMode, maskMode);
        const k = o.key;
        gl.uniform1f(Q.u.keyOn, k ? 1 : 0);
        gl.uniform3fv(Q.u.keyColor, k ? k.color : [0, 1, 0]);
        gl.uniform1f(Q.u.keySim, k ? k.similarity : 0.3);
        gl.uniform1f(Q.u.keyBlend, k ? k.blend : 0.1);
        gl.uniform1i(Q.u.spill, k ? (k.spill === 'blue' ? 2 : k.spill ? 1 : 0) : 0);
        gl.uniform1f(Q.u.keyFirst, k && k.first !== false ? 1 : 0);
        gl.uniform1f(Q.u.lutSize, (o.lut || this.identity).size);
        gl.uniform1f(Q.u.useLut, o.lut ? 1 : 0);
        gl.uniform4fv(Q.u.outer, o.outer);
        gl.uniform4fv(Q.u.inner, o.inner);
        gl.uniform4fv(Q.u.edge, o.edge || [0, 0, 0, 0]);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1f(Q.u.opacity, o.opacity ?? 1);
        const blendMode=({multiply:1,screen:2,overlay:3,softlight:4,difference:5})[o.blendMode]||0;
        gl.uniform1i(Q.u.blendMode,blendMode);
        if(blendMode){const back=this.texture('blend-background');gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,back.tex);gl.copyTexImage2D(gl.TEXTURE_2D,0,gl.RGBA,0,0,W,H,0);gl.uniform1i(Q.u.backTex,3);}
        else gl.uniform1i(Q.u.backTex,0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      });
      gl.disable(gl.BLEND);
    }

    // ---- final: privacy blur regions and grain, to the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    const F = this.final;
    gl.useProgram(F.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.tex);
    const regs = regions.slice(0, 8);
    if (regs.length) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    const rv = new Float32Array(32);
    const pv = new Float32Array(32);
    regs.forEach((r, i) => {
      rv.set(r.rect, i * 4);
      pv.set([r.style === 'pixelate' ? 1 : r.style === 'black' ? 2 : 0, r.amount || 0, r.ellipse ? 1 : 0, r.ny || 0], i * 4);
    });
    gl.uniform1i(F.u.nreg, regs.length);
    gl.uniform4fv(F.u['reg[0]'] || F.u.reg, rv);
    gl.uniform4fv(F.u['regp[0]'] || F.u.regp, pv);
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
  const pos = (free, fallback, size, pixels) => Number.isFinite(free) ? Math.max(1/pixels-size, Math.min(1-1/pixels,free)) : fallback;
  return [pos(frame?.freeX,(1-w)*fx,w,outW), pos(frame?.freeY,(1-h)*fy,h,outH), w,h];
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
