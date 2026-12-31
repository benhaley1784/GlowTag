// Hands the game a short-lived Cloudflare TURN login. The long-lived key stays in Netlify's environment variables.
export default async () => {
  const { TURN_KEY_ID, TURN_KEY_API_TOKEN } = process.env;
  if (!TURN_KEY_ID || !TURN_KEY_API_TOKEN) return new Response('relay not configured', { status: 503 });
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 14400 }), // 4 h: longer than any sitting, since a login cannot be renewed mid-match
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) throw new Error('Cloudflare answered ' + r.status);
    const { iceServers } = await r.json();
    if (!Array.isArray(iceServers)) throw new Error('Cloudflare sent no iceServers');
    return Response.json({ iceServers }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('relay:', e.message);
    return new Response('relay unavailable', { status: 502 });
  }
};
// 60 a minute, not fewer: a whole game night, or many mobile users, can share one IP address.
export const config = { path: '/relay', method: 'GET', rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
