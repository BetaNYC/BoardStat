// The words of "Near me".
import { crosses, isRough } from '../core/near.js';
import { FT_TO_M } from '../shapes.js';
import { esc } from './dom.js';

export const NO = {
  1: 'Your location was not shared, and that is fine. Type an address here instead. To use Near me later, allow location for this site in your browser.',
  2: 'Your device could not find its location. Try again, or type an address here.',
  3: 'Finding you took too long. Try again, or type an address here.',
};
export const OUTSIDE = 'You are outside New York City, so there is nothing to show near you. Type a city address here instead.';
export const NEAR_WORDS = 'Within 1,000 feet of you, about four short blocks';
/** 90 meters is "300 feet"; 2 kilometers is "1.3 miles". Rounded up, so it never sounds better than it is. */
const about = (m) => {
  const ft = m / FT_TO_M;
  if (ft <= 1000) return `${Math.ceil(ft / 50) * 50} feet`;
  const mi = (Math.ceil(ft / 528) / 10).toFixed(1);
  return mi === '1.0' ? '1 mile' : `${mi} miles`;
};
/** The top of every Near me card. */
export const youAre = (o, name, f) => {
  const ft = o.m / FT_TO_M;
  return `<h2>Near you, ${f && isRough(o) && crosses(o, ft, f) ? 'probably ' : ''}in ${esc(name)}</h2>${isRough(o) ? `<p>Your device gave a rough location. You are somewhere in the blue circle, within about ${about(o.m)} of the dot.</p>` : ''}`;
};
export const TOO_ROUGH =
  '<p>That is too rough to say what is next to you. For that, find an address.</p><button class="go" data-find>Find an address</button>';
export const NOT_KEPT =
  '<p class="small">Your location is not saved and not in the link. The street map did load for this area.</p>';
