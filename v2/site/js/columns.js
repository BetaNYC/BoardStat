// 3D columns that keep one size on the SCREEN at every zoom, so a whole district shows tall columns (#206).
// A MapLibre custom layer (https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/): the
// graphics card scales the columns on every frame, so nothing is rebuilt and nothing jumps while the map zooms.
// ponytail: needs WebGL 2, which MapLibre asks for too.
const SIDES = 16,
  VS = `#version 300 es
in vec4 a_v; in vec2 a_at; in vec2 a_run; in vec3 a_col;
uniform mat4 u_m; uniform float u_r, u_s; out float v_lv; out vec3 v_col; flat out float v_top; out float v_light;
void main(){ float lv = mix(a_run.x, a_run.y, a_v.z); v_lv = lv; v_col = a_col; v_top = a_v.w; v_light = 0.86 + 0.14 * dot(a_v.xy, vec2(-0.6, 0.8));
  gl_Position = u_m * vec4(a_at + a_v.xy * u_r, lv * u_s, 1.0); }`,
  FS = `#version 300 es
precision highp float; in float v_lv; in vec3 v_col; flat in float v_top; in float v_light; uniform float u_seam; out vec4 o;
void main(){ float f = fract(v_lv), seam = v_top > 0.5 ? 1.0 : mix(0.89, f > 0.72 ? 0.62 : 1.0, u_seam); o = vec4(v_col * seam * (v_top > 0.5 ? 1.12 : v_light), 1.0); }`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** px(): { r, step } = a disk's radius and thickness, in screen pixels at the middle of the map. set(columns): [{ x, y, c }], c = one color number per disk, bottom first. */
export function columnLayer(ml, id, colors, px) {
  const pal = colors.map(rgb);
  let gl,
    map,
    prog,
    vao,
    buf,
    n = 0,
    verts = 0,
    next = null,
    org = null,
    cols = [],
    last = null,
    U;
  // Foot and top of a column on the screen: [x, y, depth]. A very tall column rises past the viewer's eye, where a point has no place on the screen, so its top is taken just before that.
  const ends = (p) => {
    const { m, s } = last,
      W = map.getCanvas().clientWidth,
      H = map.getCanvas().clientHeight,
      at = (k, z) => m[k] * p.mx + m[4 + k] * p.my + m[8 + k] * z + m[12 + k],
      to = (z) => {
        const w = at(3, z);
        return [((at(0, z) / w + 1) * W) / 2, ((1 - at(1, z) / w) * H) / 2, w];
      },
      w0 = at(3, 0);
    return w0 > 0 ? [to(0), to(Math.min(p.c.length * s, m[11] < 0 ? (0.8 * w0) / -m[11] : Infinity))] : [];
  };
  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    set(list) {
      cols = list;
      const o = [],
        c0 = list[0] ? ml.MercatorCoordinate.fromLngLat([list[0].x, list[0].y]) : null;
      org = c0;
      for (const p of list) {
        const m = ml.MercatorCoordinate.fromLngLat([p.x, p.y]);
        p.mx = m.x - c0.x;
        p.my = m.y - c0.y;
        for (let i = 0; i < p.c.length; ) {
          let j = i;
          while (p.c[j] === p.c[i]) j++;
          o.push(p.mx, p.my, i, j, ...pal[p.c[i]]);
          i = j;
        }
      }
      next = new Float32Array(o);
      map?.triggerRepaint();
    },
    onAdd(m, g) {
      map = m;
      gl = g;
      const sh = (t, s) => {
        const x = gl.createShader(t);
        gl.shaderSource(x, s);
        gl.compileShader(x);
        return x;
      };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('columns: ' + gl.getProgramInfoLog(prog));
      U = Object.fromEntries(['u_m', 'u_r', 'u_s', 'u_seam'].map((k) => [k, gl.getUniformLocation(prog, k)]));
      const v = [],
        at = (i) => {
          const a = (2 * Math.PI * i) / SIDES;
          return [Math.cos(a), Math.sin(a)];
        };
      for (let i = 0; i < SIDES; i++) {
        const [a, b] = at(i),
          [c, d] = at(i + 1);
        v.push(a, b, 0, 0, c, d, 0, 0, a, b, 1, 0, a, b, 1, 0, c, d, 0, 0, c, d, 1, 0, 0, 0, 1, 1, a, b, 1, 1, c, d, 1, 1);
      }
      verts = v.length / 4;
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const attr = (k, size, stride, off, div) => {
        const l = gl.getAttribLocation(prog, k);
        gl.enableVertexAttribArray(l);
        gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off);
        gl.vertexAttribDivisor(l, div);
      };
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
      attr('a_v', 4, 0, 0, 0);
      buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      attr('a_at', 2, 28, 0, 1);
      attr('a_run', 2, 28, 8, 1);
      attr('a_col', 3, 28, 16, 1);
      gl.bindVertexArray(null);
    },
    render(g, args) {
      if (next) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, next, gl.STATIC_DRAW);
        n = next.length / 7;
        next = null;
      }
      if (!n) {
        last = null;
        return;
      }
      // Positions are kept relative to the first column: whole-world numbers are too coarse for the graphics card.
      const M = args.defaultProjectionData.mainMatrix,
        m = Array.from(M),
        w = 512 * 2 ** map.getZoom();
      for (let i = 0; i < 4; i++) m[12 + i] = M[i] * org.x + M[4 + i] * org.y + M[12 + i];
      last = { m, px: px(), w };
      last.r = last.px.r / w;
      last.s = last.px.step / w;
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(U.u_m, false, new Float32Array(m));
      gl.uniform1f(U.u_r, last.r);
      gl.uniform1f(U.u_s, last.s);
      gl.uniform1f(U.u_seam, Math.max(0, Math.min(1, last.px.step - 1))); // disks too thin to see blend into one color
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, verts, n);
      gl.bindVertexArray(null);
    },
    /** The front column under a screen point, or -1. */
    hit(x, y, slop) {
      if (!last) return -1;
      const R = last.px.r;
      let best = -1,
        bd = Infinity;
      cols.forEach((p, i) => {
        const [a, b] = ends(p);
        if (!a) return;
        const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2,
          t = l ? Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l)) : 0,
          d = Math.hypot(x - a[0] - t * (b[0] - a[0]), y - a[1] - t * (b[1] - a[1])),
          off = Math.max(0, d - R) * 1e6 + a[2];
        if (d <= R + slop && off < bd) {
          bd = off;
          best = i;
        }
      });
      return best;
    },
    ends: (i) => (last ? ends(cols[i]) : []),
    last: () => last,
    drawn: () => n,
    count: () => cols.length,
    disks: () => cols.reduce((n, p) => n + p.c.length, 0), // for the tests
    screen(i) {
      const p = cols[i],
        z = last && p.c.length * last.s * 0.5;
      return last && [0, 1, 3].map((k) => last.m[k] * p.mx + last.m[4 + k] * p.my + last.m[8 + k] * z + last.m[12 + k]);
    },
  };
}
