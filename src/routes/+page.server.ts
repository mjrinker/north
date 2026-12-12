import { redirect } from '@sveltejs/kit';

// Keep the query so links like /?habit=Run&timer=start still work.
export function load({ url }) {
  throw redirect(307, '/today' + url.search);
}
