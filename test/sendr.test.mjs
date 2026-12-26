import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { Sendr, SendrError, verifyWebhook } from '../dist/index.js';

// A stand-in for the API: gives the queued answers in order and remembers what it was asked.
let answers = [];
let asked = [];
const server = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  asked.push({ method: req.method, url: req.url, headers: req.headers, body: body && JSON.parse(body) });
  const [status, answer, headers] = answers.shift();
  if (status === 'drop') return req.socket.destroy();
  res.writeHead(status, headers).end(typeof answer === 'string' ? answer : JSON.stringify(answer));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
after(() => server.close());
const sendr = new Sendr('sk_test', { baseUrl: `http://127.0.0.1:${server.address().port}/` });
const ok = [202, { id: '1', status: 'queued' }];
const failure = (status, code) => [status, { error: { code, message: 'm' } }];
const given = (...a) => {
  answers = a;
  asked = [];
};
const mail = { from: 'a@a.com', to: 'b@b.com', subject: 's', text: 't' };

test('sends, with files as base64', async () => {
  given(ok);
  const file = new Uint8Array(100_000).map((_, i) => i % 256);
  const r = await sendr.emails.send({
    ...mail,
    scheduled_at: new Date(0),
    attachments: [
      { filename: 'a.bin', content: file },
      { filename: 'b.txt', content: 'aGk=' },
    ],
  });
  assert.equal(r.id, '1');
  const [{ headers, body, url }] = asked;
  assert.equal(url, '/v1/emails');
  assert.equal(headers.authorization, 'Bearer sk_test');
  assert.equal(body.scheduled_at, '1970-01-01T00:00:00.000Z');
  assert.equal(body.attachments[0].content, Buffer.from(file).toString('base64'));
  assert.equal(body.attachments[1].content, 'aGk=');
});

test('tries a send again with the same key, so it goes out once', async () => {
  given(['drop'], [502, '<html>'], ok);
  await sendr.emails.send(mail);
  assert.equal(asked.length, 3);
  assert.ok(asked[0].headers['idempotency-key']);
  assert.equal(new Set(asked.map((a) => a.headers['idempotency-key'])).size, 1);
});

test('gives up after two more tries', async () => {
  given(...Array(3).fill(failure(500, 'internal')));
  await assert.rejects(sendr.emails.get('x'), { status: 500 });
  assert.equal(asked.length, 3);
});

test('does not repeat what would be done twice, or what waiting will not fix', async () => {
  given(failure(500, 'internal'));
  await assert.rejects(sendr.webhooks.create({ url: 'https://a.com', events: ['email.sent'] }), { status: 500 });
  given(failure(429, 'plan_limit'));
  await assert.rejects(sendr.emails.send(mail), (e) => e instanceof SendrError && e.code === 'plan_limit');
  assert.equal(asked.length, 1);
});

test('waits as long as it is told when it is too fast', async () => {
  given([429, { error: { code: 'rate_limited', message: 'm' } }, { 'retry-after': '1' }], [201, { id: 'w' }]);
  const start = Date.now();
  await sendr.webhooks.create({ url: 'https://a.com', events: ['email.sent'] });
  assert.ok(Date.now() - start >= 990);
});

test('puts ids and filters in the address safely, and takes empty answers', async () => {
  given([204, ''], [200, { data: [], next_cursor: null }]);
  assert.equal(await sendr.suppressions.remove('a/b+c@d.com'), undefined);
  assert.equal(asked[0].url, '/v1/suppressions/a%2Fb%2Bc%40d.com');
  await sendr.emails.list({ to: 'a+b@c.com', cursor: undefined });
  assert.equal(asked[1].url, '/v1/emails?to=a%2Bb%40c.com');
});

test('needs a key, and works with require()', () => {
  delete process.env.SENDR_API_KEY;
  assert.throws(() => new Sendr(), /SENDR_API_KEY/);
  assert.equal(createRequire(import.meta.url)('../dist/index.js').Sendr, Sendr);
});

test('verifies webhooks', async () => {
  const secret = `whsec_${Buffer.from('a secret').toString('base64')}`;
  const body = JSON.stringify({ type: 'email.delivered', timestamp: 'now', data: { name: 'Zoë' } });
  const signed = (at = Math.floor(Date.now() / 1000), key = 'a secret') => ({
    'webhook-id': 'e1',
    'webhook-timestamp': String(at),
    'webhook-signature': `v1,${createHmac('sha256', key).update(`e1.${at}.${body}`).digest('base64')}`,
  });
  const good = signed();
  assert.equal((await verifyWebhook(body, good, secret)).data.name, 'Zoë');
  assert.equal((await verifyWebhook(Buffer.from(body), new Headers(good), secret)).type, 'email.delivered');
  const two = { ...good, 'webhook-signature': `v1,!! ${signed(undefined, 'old')['webhook-signature']} ${good['webhook-signature']}` };
  await verifyWebhook(body, two, secret);

  const refused = (b, h, s = secret) => assert.rejects(verifyWebhook(b, h, s), /Webhook refused/);
  await refused(`${body} `, good);
  await refused(body, signed(undefined, 'other'));
  await refused(body, signed(Math.floor(Date.now() / 1000) - 301));
  await refused(body, signed('soon'));
  await refused(body, {});
  await refused(body, good, '');
});
