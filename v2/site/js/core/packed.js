// Reads a small packed data file: some notes, then plain lists of numbers. packed.py writes it.
// Numbers are kept column by column, which gzip shrinks well and a browser reads with no parsing.
//
//   0..4   "BMC1"
//   4..8   length of the notes (uint32; every number in the file is little-endian)
//   8..    the notes, JSON: { meta, columns: [[name, type, how many, 1 if saved as differences], ...] }
//   then   each column in turn, starting at a multiple of 8, and nothing after the last

const TYPES = { u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, f64: Float64Array };
const pad = (/** @type {number} */ n) => Math.ceil(n / 8) * 8;

/**
 * @param {Uint8Array<any>} bytes the whole file, already un-gzipped
 * @returns {{meta: any, columns: Record<string, Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array>}}
 */
export function unpack(bytes) {
	if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'BMC1') throw new Error('not a packed data file');
	if (bytes.byteOffset % 8) bytes = new Uint8Array(bytes); // number lists must start at a multiple of 8 in memory
	const notes = 8 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
	if (notes > bytes.length) throw new Error('the packed data file is cut short');
	const { meta, columns } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, notes)));
	/** @type {Record<string, any>} */
	const out = {};
	let at = pad(notes);
	for (const [name, type, n, differences] of columns) {
		const Type = TYPES[/** @type {keyof typeof TYPES} */ (type)];
		if (!Type) throw new Error(`packed data file: no such type ${type}`);
		if (at + n * Type.BYTES_PER_ELEMENT > bytes.length) throw new Error('the packed data file is cut short');
		let list = new Type(bytes.buffer, bytes.byteOffset + at, n);
		if (differences) {
			list = list.slice(); // reading the same bytes twice must give the same numbers
			for (let i = 1; i < n; i++) list[i] += list[i - 1]; // wraps round, as packed.py does
		}
		out[name] = list;
		at = pad(at + n * Type.BYTES_PER_ELEMENT);
	}
	if (at !== bytes.length) throw new Error('the packed data file is damaged: its columns do not add up to its length');
	return { meta, columns: out };
}
