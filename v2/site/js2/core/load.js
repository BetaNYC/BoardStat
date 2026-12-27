// Polite loading: one request for each file, a few tries when the connection drops, and honest progress.

/** @typedef {{done: number, total: number}} Progress bytes so far, and in all; total is 0 when nobody knows it */
/**
 * @typedef {{as?: 'json' | 'text' | 'bytes' | ((bytes: Uint8Array) => any), size?: number, onProgress?: (p: Progress) => void, signal?: AbortSignal | null, init?: RequestInit}} How
 * as: how to read the file, or your own reader, such as unpack from packed.js. What it gives back is what is kept, for
 * this file and this reader: give the same function each time, not a new one.
 * signal: stop waiting. The request itself stops when nobody else waits for the file.
 * size: bytes before gzip, if you know it. Browsers hide the true size of a gzipped file, so without it there may be no total.
 */

const READ = {
	bytes: (/** @type {Uint8Array} */ b) => b,
	text: (/** @type {Uint8Array} */ b) => new TextDecoder().decode(b),
	json: (/** @type {Uint8Array} */ b) => JSON.parse(new TextDecoder().decode(b))
};
/** Worth another try: the server is busy or the line is bad. A 404 is not. */
const AGAIN = [408, 429, 500, 502, 503, 504];
/** The longest a server may ask us to wait before we give up and let the person decide, in ms. */
const LONGEST_WAIT = 10_000;

/** The seconds a server asks us to wait, from its Retry-After: a number or a date. Null when it does not say. @param {Headers} headers */
export function retryAfter(headers) {
	const text = headers.get('Retry-After')?.trim();
	if (!text) return null;
	const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - Date.now()) / 1000);
	return Number.isNaN(seconds) ? null : Math.max(0, seconds);
}

/** What a failed load throws. `url` says which file; `status` is the server's answer, or 0 for no answer. */
export class LoadError extends Error {
	/** @param {string} url @param {number} status @param {unknown} [cause] */
	constructor(url, status, cause) {
		super(`${url} did not load${status ? ` (HTTP ${status})` : ''}`, { cause });
		this.name = 'LoadError';
		this.url = url;
		this.status = status;
	}
}

/**
 * A loader keeps every file it has read, for as long as the page is open. Asking twice makes one request, also
 * while the first is still on its way. A failure is not kept, so "Try again" can simply ask again.
 * @param {{fetch?: typeof fetch, tries?: number, quietMs?: number, wait?: (ms: number) => Promise<any>}} [o]
 * quietMs: give up on a try when nothing has come for this long. fetch and wait are there for tests.
 */
export function createLoader({ fetch: get = (...a) => globalThis.fetch(...a), tries = 3, quietMs = 20_000, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
	/** By address, then by reader. @type {Map<string, Map<How['as'], Entry>>} */
	const files = new Map();
	/** @typedef {{file: Promise<any>, tell: Set<(p: Progress) => void>, waiting: number, stop: AbortController, done: boolean}} Entry */

	/** One try. @param {string} url @param {How} how @param {(p: Progress) => void} tell @param {AbortSignal} left everyone stopped waiting @returns {Promise<Uint8Array>} */
	async function once(url, { size = 0, init }, tell, left) {
		const stop = new AbortController();
		const leave = () => stop.abort(left.reason);
		left.addEventListener('abort', leave);
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		let timer;
		const alive = () => {
			clearTimeout(timer);
			timer = setTimeout(() => stop.abort(new Error('nothing came for too long')), quietMs);
		};
		try {
			alive();
			const res = await get(url, { ...init, signal: stop.signal });
			if (!res.ok) {
				const after = (retryAfter(res.headers) ?? 0) * 1000;
				res.body?.cancel().catch(() => {});
				throw Object.assign(new LoadError(url, res.status), { after });
			}
			// Content-Length counts the bytes on the wire; we count them after gzip. They only match with no gzip, and a
			// browser does not say so for another site's file (type "cors").
			const total = size || (res.type !== 'cors' && !res.headers.get('Content-Encoding') && Number(res.headers.get('Content-Length'))) || 0;
			const parts = [];
			let done = 0;
			tell({ done, total });
			if (res.body) {
				const reader = res.body.getReader();
				for (;;) {
					const { done: end, value } = await reader.read();
					if (end) break;
					alive();
					parts.push(value);
					done += value.length;
					tell({ done, total: total && Math.max(total, done) });
				}
			}
			const bytes = new Uint8Array(done);
			let at = 0;
			for (const p of parts) {
				bytes.set(p, at);
				at += p.length;
			}
			return bytes;
		} finally {
			clearTimeout(timer);
			left.removeEventListener('abort', leave);
		}
	}

	/** @param {string} url @param {How} how @param {(p: Progress) => void} tell @param {AbortSignal} left */
	async function fetchFile(url, how, tell, left) {
		for (let n = 1; ; n++) {
			/** @type {Uint8Array} */
			let bytes;
			try {
				left.throwIfAborted();
				bytes = await once(url, how, tell, left);
			} catch (e) {
				if (left.aborted) throw left.reason;
				const status = e instanceof LoadError ? e.status : 0;
				const pause = Math.max(/** @type {any} */ (e)?.after ?? 0, 500 * 3 ** (n - 1));
				if (n >= tries || (status && !AGAIN.includes(status)) || pause > LONGEST_WAIT) throw e instanceof LoadError ? e : new LoadError(url, 0, e);
				await wait(pause);
				continue;
			}
			const read = typeof how.as === 'function' ? how.as : READ[how.as ?? 'json'];
			try {
				return await read(bytes);
			} catch (e) {
				throw new LoadError(url, 0, e); // the file came, but it is not what we expected
			}
		}
	}

	/** Load one file, or get the one already here. @param {string} url @param {How} [how] @returns {Promise<any>} */
	function load(url, how = {}) {
		const { as = 'json', onProgress, signal = how.init?.signal } = how;
		if (signal?.aborted) return Promise.reject(signal.reason);
		const kept = files.get(url) ?? new Map();
		files.set(url, kept);
		/** @type {Entry} */
		let f = kept.get(as);
		if (!f) {
			/** @type {Set<(p: Progress) => void>} */
			const tell = new Set();
			const stop = new AbortController();
			f = { tell, stop, waiting: 0, done: false, file: fetchFile(url, how, (p) => tell.forEach((t) => t(p)), stop.signal) };
			kept.set(as, f);
			const mine = f;
			f.file.then(() => { mine.done = true; tell.clear(); }, () => { if (kept.get(as) === mine) kept.delete(as); });
		}
		if (f.done) return f.file;
		const mine = f;
		mine.waiting++;
		const hear = onProgress && ((/** @type {Progress} */ p) => onProgress(p)); // one for each caller, also when two give the same function
		if (hear) mine.tell.add(hear);
		if (!signal) return mine.file;
		return new Promise((ok, no) => {
			const leave = () => {
				if (hear) mine.tell.delete(hear);
				if (--mine.waiting === 0 && !mine.done) {
					if (kept.get(as) === mine) kept.delete(as); // a later ask starts again
					mine.stop.abort(signal.reason);
				}
				no(signal.reason);
			};
			signal.addEventListener('abort', leave, { once: true });
			mine.file.then(ok, no).finally(() => signal.removeEventListener('abort', leave));
		});
	}

	/**
	 * Load several files at once, with one progress for all of them. The total is 0 until it is known for every file.
	 * @param {({url: string} & How)[]} list @param {(p: Progress) => void} [onProgress] @returns {Promise<any[]>}
	 */
	function loadAll(list, onProgress = () => {}) {
		const each = list.map((f) => ({ done: 0, total: f.size ?? 0, here: false }));
		let over = false; // one file failed: the others may still finish, but there is nothing left to say
		const say = () => over || onProgress({ done: each.reduce((n, p) => n + p.done, 0), total: each.every((p) => p.total || p.here) ? each.reduce((n, p) => n + p.total, 0) : 0 });
		return Promise.all(
			list.map(({ url, ...how }, i) =>
				load(url, { ...how, onProgress: (p) => { each[i] = { ...p, here: false }; say(); } }).then((file) => {
					const n = each[i].done || each[i].total; // no bytes came when it was here already
					each[i] = { done: n, total: n, here: true };
					say();
					return file;
				})
			)
		).catch((e) => {
			over = true;
			throw e;
		});
	}

	return { load, loadAll };
}

/**
 * Only the newest answer may draw, so a slow old one cannot cover a new one:
 * const turn = latest(); ... const mine = turn.next(); const rows = await ask(); if (turn.isLatest(mine)) draw(rows);
 */
export function latest() {
	let n = 0;
	return { next: () => ++n, isLatest: (/** @type {number} */ t) => t === n };
}
