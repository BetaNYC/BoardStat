// Sends "Report a data problem" to BetaNYC's data-issue intake on www.beta.nyc. The form and its words belong to each site.
// The server refuses any field it does not know, so change the fields here only together with the server.
// Privacy: the ? and # parts of a page's link can hold a street address or a map's place, so they are cut off here,
// except the ?parameters a site names in `keep`. A street address in the path itself is for the site to take out.
import { retryAfter } from './load.js';

export const REPORT_URL = 'https://www.beta.nyc/wp-json/betanyc-data/v1/report';
/** The most characters the server takes. */
export const LIMITS = { description: 2000, record: 300, name: 100, email: 200, page_url: 500 };

/** Characters as the server counts them. @param {string} text */
export const charCount = (text) => Math.max([...text.trim()].length, [...text.normalize('NFKC').trim()].length);

/** Cut a text that is too long, as the server counts it, and never through the middle of an emoji. @param {string} text @param {number} most */
function cut(text, most) {
	if (charCount(text) <= most) return text.trim();
	const whole = text.normalize('NFKC').trim();
	let out = '', n = 0;
	for (const part of Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(whole), (s) => s.segment) : whole) {
		n += [...part].length;
		if (n > most) break;
		out += part;
	}
	return out.trim();
}

/** A page's address without its # part, and with only these ?parameters. '' when it is no web address. @param {string} href @param {readonly string[]} [keep] */
export function cleanUrl(href, keep = []) {
	if (!URL.canParse(href)) return '';
	const u = new URL(href);
	const name = (/** @type {string} */ pair) => [...new URLSearchParams(pair).keys()][0];
	const kept = u.search.slice(1).split('&').filter((pair) => pair && keep.includes(name(pair))); // as written, not encoded again
	return /^https?:$/.test(u.protocol) ? u.origin + u.pathname + (kept.length ? `?${kept.join('&')}` : '') : '';
}

/**
 * What to send. Fields that are empty are left out. It throws a RangeError, naming the field, when a needed one is
 * missing or one is too long, so check the form with charCount and LIMITS first. A name or email is never a reason to stop.
 * @param {{tool: string, pageUrl: string, keep?: readonly string[], description: string, record?: string, name?: string | null, email?: string | null, website?: string, creditOk?: boolean}} r
 * tool: the site's name at the intake. keep: the ?parameters of pageUrl to send; none unless you name them. website: the hidden field that only robots fill in.
 */
export function reportBody({ tool, pageUrl, keep, description, record = '', name, email, website = '', creditOk }) {
	const url = cleanUrl(pageUrl, keep);
	for (const [field, text] of Object.entries({ description, record, page_url: url })) {
		const n = charCount(text);
		if (n > LIMITS[/** @type {keyof typeof LIMITS} */ (field)] || (!n && (field === 'description' || field === 'page_url'))) throw new RangeError(field);
	}
	const [who, mail] = [cut(name ?? '', LIMITS.name), cut(email ?? '', LIMITS.email)];
	const contact = { ...(who && { name: who }), ...(mail && { email: mail }) };
	return {
		schema: 'betanyc-data-issue/1',
		tool,
		kind: 'problem-report',
		page_url: url,
		description: description.trim(),
		website,
		...(record.trim() && { record: record.trim() }),
		...(Object.keys(contact).length && { contact }),
		...(creditOk !== undefined && { credit_ok: creditOk })
	};
}

/**
 * Send it once. Never throws. 'sent' also when the server quietly drops a robot's report, so do not promise that
 * someone read it. 'busy': too many reports for now; retryAfter is the wait in seconds, or null.
 * @param {ReturnType<typeof reportBody>} body @param {{fetch?: typeof fetch, timeoutMs?: number}} [o]
 * @returns {Promise<{kind: 'sent' | 'busy' | 'failed', retryAfter: number | null}>}
 */
export async function sendReport(body, { fetch: send = globalThis.fetch, timeoutMs = 20_000 } = {}) {
	try {
		const res = await send(REPORT_URL, {
			method: 'POST',
			mode: 'cors',
			credentials: 'omit',
			cache: 'no-store',
			referrerPolicy: 'no-referrer', // the server checks the Origin, which browsers still send
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs)
		});
		return { kind: res.status === 201 ? 'sent' : res.status === 429 ? 'busy' : 'failed', retryAfter: retryAfter(res.headers) };
	} catch {
		return { kind: 'failed', retryAfter: null };
	}
}
