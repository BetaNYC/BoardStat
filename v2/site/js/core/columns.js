// 3D columns on a tilted map: one column for one spot, one disk for one record, no limit, and the same size on the
// screen at every zoom. The graphics card draws them all in one MapLibre custom layer, so nothing is built again
// while the map moves. From SLAM's columns.js.
// https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/ (MapLibre GL JS 6, WebGL 2)

/**
 * @typedef {{lon: number, lat: number, n: number, runs: number[][]}} Column
 * n: how many disks. runs: [color number, how many disks], bottom first; together they add up to n.
 * A site may put more on a column: hit() gives back the same object.
 */

/** Once squeezed to fit, the tallest column takes this much of the map's height. */
export const WHOLE = 0.3;
/** A disk's thickness in pixels before any squeeze, on a map this many pixels tall. @param {number} h */
export const diskPx = (h) => Math.min(5, Math.max(2.5, h / 160));
/** Is the tallest column taller than a squeeze would make it? @param {number} most its disks @param {number} h map height in pixels */
export const tooTall = (most, h) => most * diskPx(h) > WHOLE * h;
/**
 * A disk's radius and thickness in pixels. Every disk is squeezed alike, so heights stay true to the counts.
 * @param {number} most disks in the tallest column @param {number} h map height in pixels
 * @param {number} squeeze 0 is big disks, 1 is the tallest column fits; in between for a smooth change
 */
export function diskSize(most, h, squeeze) {
	const step = diskPx(h);
	return { r: Math.min(7, Math.max(5, h / 110)), step: step * Math.min(1, (WHOLE * h) / (most * step || 1)) ** (squeeze * squeeze * (3 - 2 * squeeze)) };
}

const SIDES = 16;
const VERTEX = `#version 300 es
in vec4 a_corner; in vec2 a_at; in vec2 a_run; in vec3 a_color;
uniform mat4 u_matrix; uniform float u_radius, u_step;
out float v_level; out vec3 v_color; flat out float v_top; out float v_light;
void main() {
	float level = mix(a_run.x, a_run.y, a_corner.z);
	v_level = level; v_color = a_color; v_top = a_corner.w;
	v_light = 0.86 + 0.14 * dot(a_corner.xy, vec2(-0.6, 0.8));
	gl_Position = u_matrix * vec4(a_at + a_corner.xy * u_radius, level * u_step, 1.0);
}`;
// A dark seam between disks, which fades when the disks get too thin to see.
const FRAGMENT = `#version 300 es
precision highp float;
in float v_level; in vec3 v_color; flat in float v_top; in float v_light;
uniform float u_seam; out vec4 color;
void main() {
	float seam = v_top > 0.5 ? 1.0 : mix(0.89, fract(v_level) > 0.72 ? 0.62 : 1.0, u_seam);
	color = vec4(v_color * seam * (v_top > 0.5 ? 1.12 : v_light), 1.0);
}`;

/** @param {string} hex '#rrggbb' */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** A place on MapLibre's flat world, 0 to 1 each way (its MercatorCoordinate). @param {{lon: number, lat: number}} c */
const world = ({ lon, lat }) => [(180 + lon) / 360, (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360];

/**
 * The layer: map.addLayer(columnLayer({ ... })), then set(columns).
 * @param {{id: string, colors: string[], size: (most: number, height: number) => {r: number, step: number}}} o
 * colors: '#rrggbb', picked by the color numbers in `runs`. size: asked on every frame, usually
 * (most, h) => diskSize(most, h, squeeze). While squeeze is changing, call map.triggerRepaint() from it.
 */
export function columnLayer({ id, colors, size }) {
	const palette = colors.map(rgb);
	/** @type {any} */ let map;
	/** @type {WebGL2RenderingContext} */ let gl;
	/** @type {WebGLProgram} */ let program;
	/** @type {WebGLVertexArrayObject} */ let shape;
	/** @type {WebGLBuffer[]} the drum's corners, then the pieces of the columns */ let buffers = [];
	/** @type {Record<string, WebGLUniformLocation | null>} */ let uniform = {};
	/** Where each column stands, counted from the first one: whole-world numbers are too coarse for the graphics card. @type {Map<Column, number[]>} */
	let at = new Map();
	/** Set while the graphics card is lost: how to put the layer back. @type {{above: string[], visibility: any} | null} */
	let lost = null;
	/** Did this layer draw in the frame that is being made? */
	let drew = false;
	let origin = [0, 0], most = 0, pieces = new Float32Array(), dirty = false;
	/** The last frame: the matrix, a disk's radius in pixels, and its radius and thickness on the map. @type {{m: number[], r: number, wide: number, step: number} | null} */
	let last = null;

	/** Is this very layer on the map? A new style drops it without telling it. @param {any} m the map */
	const isOn = (m) => !!m?.style && m.getLayer(id)?.implementation === layer;
	const shown = () => !!last && isOn(map) && map.getLayoutProperty(id, 'visibility') !== 'none';

	/** Phones take the graphics card away from a page in the background. MapLibre then builds the map again, but not
	 * a custom layer, so this one puts itself back: in the same place, seen or hidden as before. @param {any} m the map */
	function watch(m) {
		const remember = () => {
			if (!isOn(m)) return; // too late to ask, or not on the map
			const order = m.getLayersOrder();
			lost = { above: order.slice(order.indexOf(id) + 1), visibility: m.getLayoutProperty(id, 'visibility') };
		};
		const back = () => {
			if (lost) m.once('style.load', () => {
				const was = lost;
				lost = null;
				if (!was || isOn(m)) return;
				if (m.getLayer(id)) return letGo(); // the page put another one in its place
				m.addLayer(layer, was.above.find((other) => m.getLayer(other))); // the next one up may not be back yet
				if (was.visibility) m.setLayoutProperty(id, 'visibility', was.visibility);
			});
		};
		const settle = () => {
			if (!lost && !isOn(m)) letGo(); // a new style came, without this layer
		};
		const drawn = () => {
			if (!drew) last = null; // hidden in this frame: what we knew of the view is old
			drew = false;
		};
		const box = m.getContainer();
		box.addEventListener('webglcontextlost', remember, true); // on its way down to the canvas, before MapLibre hears it
		m.on('webglcontextlost', remember); // MapLibre says this too when it starts its workers again
		m.on('webglcontextrestored', back);
		m.on('style.load', settle);
		m.on('render', drawn);
		m.on('remove', letGo);
		return () => {
			box.removeEventListener('webglcontextlost', remember, true);
			m.off('webglcontextlost', remember);
			m.off('webglcontextrestored', back);
			m.off('style.load', settle);
			m.off('render', drawn);
			m.off('remove', letGo);
		};
	}
	/** @type {(() => void) | null} */ let unwatch = null;

	/** Give back what the graphics card holds. */
	function release() {
		if (!map) return;
		gl.deleteProgram(program);
		gl.deleteVertexArray(shape);
		for (const b of buffers) gl.deleteBuffer(b);
		map = last = null;
	}
	/** Off the map for good, unless the page adds it again. */
	function letGo() {
		lost = null;
		unwatch?.();
		unwatch = null;
		release();
	}

	/**
	 * How near the viewer a column is where the line of sight through a point of the screen meets it, or Infinity
	 * when it does not. The same 16-sided drum the graphics card draws, so the answer is the column that is seen there.
	 * @param {Column} c @param {(z: number) => [number, number, number, number]} sight x, y, depth, and room before the near edge of the view, at a height
	 */
	function depthAt(c, sight) {
		const [cx, cy] = /** @type {number[]} */ (at.get(c));
		const { wide, step } = /** @type {NonNullable<typeof last>} */ (last);
		const [x0, y0, w0, n0] = sight(0), [x1, y1, w1, n1] = sight(step); // the line, one step up
		let low = 0, high = c.n; // in steps
		const keep = (/** @type {number} */ a, /** @type {number} */ b) => { // only where a + b * height >= 0
			if (b > 0) low = Math.max(low, -a / b);
			else if (b < 0) high = Math.min(high, -a / b);
			else if (a < 0) high = -1;
		};
		keep(n0, n1 - n0);
		for (let i = 0; i < SIDES; i++) {
			const t = (2 * Math.PI * (i + 0.5)) / SIDES, nx = Math.cos(t), ny = Math.sin(t);
			keep(wide * Math.cos(Math.PI / SIDES) - (x0 - cx) * nx - (y0 - cy) * ny, -(x1 - x0) * nx - (y1 - y0) * ny);
		}
		return low > high ? Infinity : Math.min(w0 + (w1 - w0) * low, w0 + (w1 - w0) * high);
	}

	/**
	 * Where a column's foot and top are on the screen, [x, y, depth] each. Null when it is not on the screen: hidden,
	 * empty, not drawn yet, or behind the viewer. A very tall column rises past the viewer's eye, so its top is taken just before that.
	 * @param {Column} c
	 */
	function ends(c) {
		const p = at.get(c);
		if (!last || !p || !(c.n > 0) || !shown()) return null;
		const { m, step } = last, [x, y] = p;
		const { clientWidth: W, clientHeight: H } = map.getCanvas();
		const clip = (/** @type {number} */ k, /** @type {number} */ z) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
		const to = (/** @type {number} */ z) => {
			const w = clip(3, z);
			return [((clip(0, z) / w + 1) * W) / 2, ((1 - clip(1, z) / w) * H) / 2, w];
		};
		const w0 = clip(3, 0);
		return w0 > 0 ? { foot: to(0), top: to(Math.min(c.n * step, m[11] < 0 ? (0.8 * w0) / -m[11] : Infinity)) } : null;
	}

	const layer = {
		id,
		type: /** @type {const} */ ('custom'),
		renderingMode: /** @type {const} */ ('3d'),
		/** Show these columns in place of the ones before. @param {Column[]} columns */
		set(columns) {
			origin = columns.length ? world(columns[0]) : [0, 0];
			most = 0;
			at = new Map();
			const out = [];
			for (const c of columns) {
				const [x, y] = world(c).map((v, i) => v - origin[i]);
				at.set(c, [x, y]);
				most = Math.max(most, c.n);
				let from = 0;
				for (const [color, n] of c.runs) {
					if (n) out.push(x, y, from, from + n, ...palette[color]);
					from += n;
				}
			}
			pieces = new Float32Array(out);
			last = null; // hit() and ends() wait for the next frame
			dirty = true;
			map?.triggerRepaint();
		},
		/** How many disks the tallest column has. */
		get most() {
			return most;
		},
		/** MapLibre calls this when the layer is added, and again after the graphics card was lost. @param {any} m @param {WebGL2RenderingContext} g */
		onAdd(m, g) {
			letGo(); // a new style may have dropped it without a word
			map = m;
			gl = g;
			const part = (/** @type {number} */ kind, /** @type {string} */ source) => {
				const s = /** @type {WebGLShader} */ (gl.createShader(kind));
				gl.shaderSource(s, source);
				gl.compileShader(s);
				return s;
			};
			program = gl.createProgram();
			const parts = [part(gl.VERTEX_SHADER, VERTEX), part(gl.FRAGMENT_SHADER, FRAGMENT)];
			for (const s of parts) gl.attachShader(program, s);
			gl.linkProgram(program);
			for (const s of parts) gl.deleteShader(s); // the program keeps what it needs
			if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`columns: ${gl.getProgramInfoLog(program)}`);
			uniform = Object.fromEntries(['u_matrix', 'u_radius', 'u_step', 'u_seam'].map((k) => [k, gl.getUniformLocation(program, k)]));
			// One drum: its side, then its lid. Each corner is x, y, top or bottom, lid or side.
			const corners = [];
			const rim = (/** @type {number} */ i) => [Math.cos((2 * Math.PI * i) / SIDES), Math.sin((2 * Math.PI * i) / SIDES)];
			for (let i = 0; i < SIDES; i++) {
				const [a, b] = [rim(i), rim(i + 1)];
				corners.push(...a, 0, 0, ...b, 0, 0, ...a, 1, 0, ...a, 1, 0, ...b, 0, 0, ...b, 1, 0, 0, 0, 1, 1, ...a, 1, 1, ...b, 1, 1);
			}
			const attribute = (/** @type {string} */ name, /** @type {number} */ parts, /** @type {number} */ stride, /** @type {number} */ offset, /** @type {number} */ each) => {
				const k = gl.getAttribLocation(program, name);
				gl.enableVertexAttribArray(k);
				gl.vertexAttribPointer(k, parts, gl.FLOAT, false, stride, offset);
				gl.vertexAttribDivisor(k, each);
			};
			shape = gl.createVertexArray();
			gl.bindVertexArray(shape);
			buffers = [gl.createBuffer(), gl.createBuffer()];
			gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
			attribute('a_corner', 4, 0, 0, 0);
			gl.bindBuffer(gl.ARRAY_BUFFER, buffers[1]);
			attribute('a_at', 2, 28, 0, 1);
			attribute('a_run', 2, 28, 8, 1);
			attribute('a_color', 3, 28, 16, 1);
			gl.bindVertexArray(null);
			dirty = true;
			unwatch = watch(m);
		},
		onRemove() {
			if (lost) release(); // and wait for the graphics card
			else letGo();
		},
		/** @param {WebGL2RenderingContext} _ @param {any} args */
		render(_, args) {
			drew = true;
			if (dirty) {
				gl.bindBuffer(gl.ARRAY_BUFFER, buffers[1]);
				gl.bufferData(gl.ARRAY_BUFFER, pieces, gl.STATIC_DRAW);
				dirty = false;
			}
			last = null;
			if (!pieces.length) return;
			const M = args.defaultProjectionData.mainMatrix;
			const m = /** @type {number[]} */ (Array.from(M));
			for (let i = 0; i < 4; i++) m[12 + i] = M[i] * origin[0] + M[4 + i] * origin[1] + M[12 + i];
			const wide = 512 * 2 ** map.getZoom();
			const { r, step } = size(most, map.getCanvas().clientHeight);
			last = { m, r, wide: r / wide, step: step / wide };
			gl.useProgram(program);
			gl.bindVertexArray(shape);
			gl.uniformMatrix4fv(uniform.u_matrix, false, new Float32Array(m));
			gl.uniform1f(uniform.u_radius, r / wide);
			gl.uniform1f(uniform.u_step, step / wide);
			gl.uniform1f(uniform.u_seam, Math.max(0, Math.min(1, step - 1)));
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			gl.disable(gl.BLEND);
			gl.disable(gl.CULL_FACE);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, SIDES * 9, pieces.length / 7);
			gl.bindVertexArray(null);
		},
		ends,
		/**
		 * The column seen at a point of the screen. With none right there, the nearest one within `slop` pixels, as a
		 * finger may be a little off. Null when there is none. @param {number} x @param {number} y @param {number} [slop] @returns {Column | null}
		 */
		hit(x, y, slop = 0) {
			if (!last || !shown()) return null;
			const { m, r } = last;
			const { clientWidth: W, clientHeight: H } = map.getCanvas();
			const sx = (2 * x) / W - 1, sy = 1 - (2 * y) / H;
			// The line of sight: for each height, the one place that lands on this point of the screen.
			const [a, b, c, d] = [m[0] - sx * m[3], m[4] - sx * m[7], m[1] - sy * m[3], m[5] - sy * m[7]];
			const sight = (/** @type {number} */ z) => {
				const e = sx * (m[11] * z + m[15]) - m[8] * z - m[12], f = sy * (m[11] * z + m[15]) - m[9] * z - m[13];
				const px = (e * d - b * f) / (a * d - b * c), py = (a * f - c * e) / (a * d - b * c);
				const w = m[3] * px + m[7] * py + m[11] * z + m[15];
				return /** @type {[number, number, number, number]} */ ([px, py, w, m[2] * px + m[6] * py + m[10] * z + m[14] + w]);
			};
			/** @type {Column | null} */ let best = null;
			let front = Infinity;
			for (const col of at.keys()) {
				const depth = col.n > 0 ? depthAt(col, sight) : Infinity;
				if (depth < Infinity && depth <= front) [best, front] = [col, depth]; // of two just as near, the later one is drawn on top
			}
			if (best || !(slop > 0)) return best;
			for (const col of at.keys()) {
				const e = ends(col);
				if (!e) continue;
				const [ax, ay, depth] = e.foot, [bx, by] = e.top;
				const long = (bx - ax) ** 2 + (by - ay) ** 2;
				const t = long ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
				const off = Math.max(0, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) - r);
				if (off <= slop && off * 1e6 + depth < front) [best, front] = [col, off * 1e6 + depth];
			}
			return best;
		}
	};
	return layer;
}
