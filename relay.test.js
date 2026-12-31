import assert from 'node:assert/strict';
import relay from './netlify/functions/relay.mjs';

console.error = () => {}; // failures below are expected
delete process.env.TURN_KEY_ID; delete process.env.TURN_KEY_API_TOKEN;
assert.equal((await relay()).status, 503, 'no key set');

process.env.TURN_KEY_ID = 'id'; process.env.TURN_KEY_API_TOKEN = 'secret';
const iceServers = [{ urls: ['turn:x'], username: 'u', credential: 'c' }];
globalThis.fetch = async (url, o) => {
  assert.match(url, /\/keys\/id\/credentials\/generate-ice-servers$/);
  assert.equal(o.headers.Authorization, 'Bearer secret');
  return Response.json({ iceServers }, { status: 201 });
};
const ok = await relay();
assert.equal(ok.status, 200);
assert.deepEqual(await ok.json(), { iceServers });

for (const bad of [async () => new Response('secret', { status: 401 }), async () => Response.json({}), async () => { throw new Error('down'); }]) {
  globalThis.fetch = bad;
  const r = await relay();
  assert.equal(r.status, 502);
  assert.equal(await r.text(), 'relay unavailable');
}
console.log('relay ok');
