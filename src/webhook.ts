import type { WebhookEvent } from './types.js';

type HeaderBag = Headers | Record<string, string | string[] | undefined>;

const header = (h: HeaderBag, name: string) => {
  const v = h instanceof Headers ? h.get(name) : h[name];
  if (typeof v !== 'string' || !v) throw new Error(`Webhook refused: no ${name} header`);
  return v;
};
const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/**
 * Checks that a webhook really came from Sendr and is recent, and returns the event. Throws if not.
 * `body` must be the raw request body: parsed and re-written JSON won't match the signature.
 */
export async function verifyWebhook(body: string | Uint8Array, headers: HeaderBag, secret: string): Promise<WebhookEvent> {
  if (!secret) throw new Error('Webhook refused: no signing secret given');
  const id = header(headers, 'webhook-id');
  const timestamp = header(headers, 'webhook-timestamp');
  const signatures = header(headers, 'webhook-signature');
  // Written this way round so a timestamp that isn't a number is refused too.
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300))
    throw new Error('Webhook refused: its timestamp is more than 5 minutes off');

  const text = typeof body === 'string' ? body : new TextDecoder().decode(body);
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${text}`);
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  // Several signatures while a secret is being changed: one match is enough.
  for (const s of signatures.split(' ')) {
    if (!s.startsWith('v1,')) continue;
    let given: Uint8Array<ArrayBuffer>;
    try {
      given = bytes(s.slice(3));
    } catch {
      continue; // not base64
    }
    if (await crypto.subtle.verify('HMAC', key, given, signed)) return JSON.parse(text) as WebhookEvent;
  }
  throw new Error('Webhook refused: the signature does not match');
}
