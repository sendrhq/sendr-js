# sendr-js

Send email with [Sendr](https://sendr.app) from Node.js and TypeScript. No dependencies.

```bash
npm install sendr-js
```

Needs Node.js 20 or newer. Use it on your server only: an API key in browser or mobile code can be stolen.

## Send an email

Create a key under **API keys** at [platform.sendr.app](https://platform.sendr.app) and save it as `SENDR_API_KEY`.

```ts
import { Sendr } from 'sendr-js';

const sendr = new Sendr(); // reads SENDR_API_KEY, or: new Sendr('sk_...')

const { id } = await sendr.emails.send({
  from: 'Acme <hello@mail.example.com>', // a domain you verified in Sendr
  to: 'customer@example.org',
  subject: 'Your receipt',
  html: '<p>Thanks for your order!</p>',
});
```

Field names are the same as in the [API reference](https://sendr.app/api.md).

### Attachments

```ts
import { readFile } from 'node:fs/promises';

await sendr.emails.send({
  from: 'hello@mail.example.com',
  to: 'customer@example.org',
  subject: 'Your invoice',
  text: 'The invoice is attached.',
  attachments: [{ filename: 'invoice.pdf', content: await readFile('invoice.pdf') }],
});
```

A string as `content` must already be base64. The whole email can be at most 10 MB once encoded.

### Later, or many at once

```ts
const { id } = await sendr.emails.send({ ...email, scheduled_at: new Date(Date.now() + 3_600_000) });
await sendr.emails.reschedule(id, '2027-01-15T09:00:00Z');
await sendr.emails.cancel(id);

await sendr.emails.batch([email1, email2]); // up to 100, all accepted or none
```

## Errors and retries

A failed call throws a `SendrError` with a `status`, a `code` and a `message`.

```ts
import { SendrError } from 'sendr-js';

try {
  await sendr.emails.send(email);
} catch (e) {
  if (e instanceof SendrError && e.code === 'domain_not_verified') {
    // ...
  }
  throw e;
}
```

When Sendr can't be reached, has a problem, or says you're going too fast, the call is tried up to two more times, if that is safe. Each send has its own key, so these retries never send an email twice.

If your own code might run the same send again, like a job that restarts, give it a key yourself:

```ts
await sendr.emails.send(email, { idempotencyKey: `receipt-${order.id}` });
```

## Webhooks

Check that a webhook came from Sendr before you trust it. Pass the raw body, not parsed JSON.

```ts
import { verifyWebhook } from 'sendr-js';

export async function POST(request: Request) {
  const event = await verifyWebhook(
    await request.text(),
    request.headers,
    process.env.SENDR_WEBHOOK_SECRET!,
  ); // throws if it isn't genuine

  if (event.type === 'email.bounced') {
    // ...
  }
  return new Response();
}
```

In Express, use `express.raw({ type: 'application/json' })` on that route and pass `req.body` and `req.headers`.

## Everything else

```ts
await sendr.contacts.save({ email: 'ann@example.org', first_name: 'Ann', email_consent: 'subscribed' });
await sendr.events.send({ name: 'order_placed', contact: { email: 'ann@example.org' } });
```

There are also `broadcasts`, `lists`, `segments`, `templates`, `suppressions`, `domains` and `webhooks`. Your editor shows their methods. For any other endpoint:

```ts
const usage = await sendr.request('GET', '/v1/usage');
```

Lists come in pages:

```ts
let cursor: string | undefined;
do {
  const page = await sendr.contacts.list({ limit: 100, cursor });
  for (const contact of page.data) console.log(contact.email);
  cursor = page.next_cursor ?? undefined;
} while (cursor);
```

Options: `new Sendr(key, { timeout: 60_000, retries: 2 })`.

## Coming from version 1

Version 2 is a new library for the new Sendr API, and version 1 no longer works with it. Create a new key, then use `new Sendr()` instead of `new SendrClient()`.

## License

MIT
