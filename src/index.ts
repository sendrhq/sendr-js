import type * as T from './types.js';

export type * from './types.js';
export { verifyWebhook } from './webhook.js';

/** Any answer that isn't a success. `status` is 0 when Sendr couldn't be reached. */
export class SendrError extends Error {
  override name = 'SendrError';
  constructor(
    readonly status: number,
    /** Like validation_error, domain_not_verified, plan_limit or rate_limited. */
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export type Options = {
  baseUrl?: string;
  /** Milliseconds to wait for each try. Default 60,000. */
  timeout?: number;
  /** How many more times to try when it is safe to. Default 2. */
  retries?: number;
};
type Query = Record<string, string | number | undefined>;
type Request = {
  body?: unknown;
  query?: Query;
  idempotencyKey?: string;
  /** Doing it twice changes nothing, so it can be tried again after a lost answer. */
  repeatable?: boolean;
};
type SendOptions = {
  /** The same key never sends twice. Made for you when left out, which covers the automatic retries. */
  idempotencyKey?: string;
};
type Paging = { limit?: number; cursor?: string };

const id = encodeURIComponent;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function base64(content: Uint8Array | string) {
  if (typeof content === 'string') return content;
  let s = '';
  // In pieces: one call with a whole file has too many arguments.
  for (let i = 0; i < content.length; i += 0x8000) s += String.fromCharCode(...content.subarray(i, i + 0x8000));
  return btoa(s);
}

export class Sendr {
  readonly #key: string;
  readonly #baseUrl: string;
  readonly #timeout: number;
  readonly #retries: number;

  /** Without a key, uses the SENDR_API_KEY environment variable. */
  constructor(apiKey?: string, options: Options = {}) {
    const key = apiKey ?? (typeof process === 'undefined' ? undefined : process.env.SENDR_API_KEY);
    if (!key) throw new Error('No API key: pass one to new Sendr(), or set SENDR_API_KEY');
    this.#key = key;
    this.#baseUrl = (options.baseUrl ?? 'https://api.sendr.app').replace(/\/+$/, '');
    this.#timeout = options.timeout ?? 60_000;
    this.#retries = options.retries ?? 2;
  }

  /** Any endpoint, including ones without their own method here: https://sendr.app/api.md */
  async request<R = unknown>(method: string, path: string, r: Request = {}): Promise<R> {
    const url = new URL(this.#baseUrl + path);
    for (const [k, v] of Object.entries(r.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { authorization: `Bearer ${this.#key}`, 'user-agent': 'sendr-js/2' };
    if (r.body !== undefined) headers['content-type'] = 'application/json';
    if (r.idempotencyKey) headers['idempotency-key'] = r.idempotencyKey;
    const body = r.body === undefined ? undefined : JSON.stringify(r.body);
    const repeatable = r.repeatable || !!r.idempotencyKey || method === 'GET';

    for (let tries = 0; ; tries++) {
      let error: SendrError;
      let wait = 500 * 2 ** tries * (0.5 + Math.random() / 2);
      let again = repeatable;
      try {
        const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(this.#timeout) });
        const text = await res.text();
        if (res.ok) return (text ? JSON.parse(text) : undefined) as R;
        let e: { code?: string; message?: string } | undefined;
        try {
          e = JSON.parse(text).error;
        } catch {} // not from the API itself, like a load balancer's error page
        error = new SendrError(res.status, e?.code ?? 'http_error', e?.message ?? `Sendr answered ${res.status}`);
        // Too fast: nothing was done, so any request can go again. A used-up plan won't change by waiting.
        if (error.code === 'rate_limited') {
          again = true;
          wait = Math.max(wait, Number(res.headers.get('retry-after') ?? 0) * 1000);
        } else if (res.status < 500) again = false;
      } catch (cause) {
        error = new SendrError(0, 'connection_error', `Could not reach Sendr: ${(cause as Error).message}`, { cause });
      }
      if (!again || tries >= this.#retries || wait > 60_000) throw error;
      await sleep(wait);
    }
  }

  readonly emails = {
    send: ({ attachments, ...email }: T.SendEmail, o: SendOptions = {}) =>
      this.request<T.Queued>('POST', '/v1/emails', {
        body: { ...email, attachments: attachments?.map((a) => ({ ...a, content: base64(a.content) })) },
        idempotencyKey: o.idempotencyKey ?? crypto.randomUUID(),
      }),
    /** Up to 100 separate emails: all are accepted, or none. No attachments. */
    batch: (emails: T.BatchEmail[], o: SendOptions = {}) =>
      this.request<{ data: T.Queued[] }>('POST', '/v1/emails/batch', {
        body: emails,
        idempotencyKey: o.idempotencyKey ?? crypto.randomUUID(),
      }),
    get: (email: string) => this.request<T.EmailDetail>('GET', `/v1/emails/${id(email)}`),
    list: (query: Paging & { status?: T.EmailStatus; delivery?: T.Delivery; to?: string } = {}) =>
      this.request<T.Page<T.Email>>('GET', '/v1/emails', { query }),
    /** Only while it is still scheduled. */
    cancel: (email: string) => this.request<T.Scheduled>('POST', `/v1/emails/${id(email)}/cancel`),
    reschedule: (email: string, scheduled_at: string | Date) =>
      this.request<T.Scheduled>('PATCH', `/v1/emails/${id(email)}`, { body: { scheduled_at }, repeatable: true }),
  };

  readonly broadcasts = {
    send: (broadcast: T.SendBroadcast, o: SendOptions = {}) =>
      this.request<{ id: string; status?: string; scheduled_at?: string | null; recipients?: number }>(
        'POST',
        '/v1/broadcasts',
        { body: broadcast, idempotencyKey: o.idempotencyKey ?? crypto.randomUUID() },
      ),
    get: (broadcast: string) => this.request<T.Json>('GET', `/v1/broadcasts/${id(broadcast)}`),
    list: (query: Paging = {}) => this.request<T.Page<T.Json>>('GET', '/v1/broadcasts', { query }),
    cancel: (broadcast: string) => this.request<T.Scheduled>('POST', `/v1/broadcasts/${id(broadcast)}/cancel`),
    reschedule: (broadcast: string, scheduled_at: string | Date) =>
      this.request<T.Scheduled>('PATCH', `/v1/broadcasts/${id(broadcast)}`, {
        body: { scheduled_at },
        repeatable: true,
      }),
  };

  readonly contacts = {
    /** Creates the contact, or updates the one with the same external_id, email or phone. */
    save: (contact: T.ContactInput) =>
      this.request<T.Contact>('POST', '/v1/contacts', { body: contact, repeatable: true }),
    /** Many at once, all or nothing. `list` also adds them all to that list. */
    import: (contacts: T.ContactInput[], o: { source?: string; list?: string; keep_unsubscribed?: boolean } = {}) =>
      this.request<{ created: number; updated: number; kept_unsubscribed?: number }>('POST', '/v1/contacts/batch', {
        body: { ...o, contacts },
        repeatable: true,
      }),
    get: (contact: string) =>
      this.request<T.Contact & { consent_history: T.Json[] }>('GET', `/v1/contacts/${id(contact)}`),
    list: (
      query: Paging & {
        email?: string;
        external_id?: string;
        email_consent?: T.Consent;
        segment_id?: string;
        list?: string;
      } = {},
    ) => this.request<T.Page<T.Contact>>('GET', '/v1/contacts', { query }),
    update: (contact: string, changes: T.ContactInput) =>
      this.request<T.Contact>('PATCH', `/v1/contacts/${id(contact)}`, { body: changes, repeatable: true }),
    /** Erases the person for good, including their address in the email log. */
    delete: (contact: string) => this.request<void>('DELETE', `/v1/contacts/${id(contact)}`),
  };

  readonly lists = {
    list: () => this.request<{ data: { name: string; members: number }[] }>('GET', '/v1/lists'),
    add: (list: string, contact_ids: string[]) =>
      this.request<{ name: string; added: number }>('POST', `/v1/lists/${id(list)}/members`, {
        body: { contact_ids },
        repeatable: true,
      }),
    remove: (list: string, contact: string) =>
      this.request<void>('DELETE', `/v1/lists/${id(list)}/members/${id(contact)}`),
  };

  readonly segments = {
    create: (segment: { name: string; filter: T.Json }) =>
      this.request<T.Segment>('POST', '/v1/segments', { body: segment }),
    get: (segment: string) =>
      this.request<T.Segment & { contacts: number; subscribed: number }>('GET', `/v1/segments/${id(segment)}`),
    list: () => this.request<{ data: T.Segment[] }>('GET', '/v1/segments'),
    update: (segment: string, changes: { name?: string; filter?: T.Json }) =>
      this.request<T.Segment>('PATCH', `/v1/segments/${id(segment)}`, { body: changes, repeatable: true }),
    delete: (segment: string) => this.request<void>('DELETE', `/v1/segments/${id(segment)}`),
  };

  readonly events = {
    /** Something a person did, like order_placed. Starts and ends the automations that use it. */
    send: (event: T.Event) =>
      this.request<{ contact_id?: string; entered?: number; exited?: number; replayed?: boolean }>(
        'POST',
        '/v1/events',
        { body: { ...event, idempotency_key: event.idempotency_key ?? crypto.randomUUID() }, repeatable: true },
      ),
  };

  readonly templates = {
    create: (template: T.TemplateInput) => this.request<T.Template>('POST', '/v1/templates', { body: template }),
    /** By id or alias. */
    get: (template: string) => this.request<T.Template>('GET', `/v1/templates/${id(template)}`),
    list: () =>
      this.request<{ data: (Pick<T.Template, 'id' | 'name' | 'alias' | 'version' | 'subject' | 'updated_at'> & { visual: boolean })[] }>(
        'GET',
        '/v1/templates',
      ),
    update: (template: string, changes: Partial<T.TemplateInput>) =>
      this.request<T.Template>('PATCH', `/v1/templates/${id(template)}`, { body: changes }),
    delete: (template: string) => this.request<void>('DELETE', `/v1/templates/${id(template)}`),
    /** The finished subject, html and text, without sending anything. */
    preview: (template: string, body: { data?: T.Json; contact_id?: string; email?: string } = {}) =>
      this.request<{ subject: string; html: string | null; text: string | null; version: number }>(
        'POST',
        `/v1/templates/${id(template)}/preview`,
        { body, repeatable: true },
      ),
  };

  readonly suppressions = {
    list: (query: Paging & { email?: string } = {}) =>
      this.request<T.Page<T.Suppression>>('GET', '/v1/suppressions', { query }),
    add: (email: string, scope?: 'marketing' | 'all') =>
      this.request<T.Suppression>('POST', '/v1/suppressions', { body: { email, scope } }),
    remove: (email: string) => this.request<void>('DELETE', `/v1/suppressions/${id(email)}`),
  };

  /** Domains and webhooks need a key with full access. */
  readonly domains = {
    /** The answer's `records` are what to add at your DNS provider. */
    create: (name: string) => this.request<T.Domain>('POST', '/v1/domains', { body: { name } }),
    get: (domain: string) => this.request<T.Domain>('GET', `/v1/domains/${id(domain)}`),
    list: () => this.request<{ data: T.Domain[] }>('GET', '/v1/domains'),
    /** Checks the DNS records now. */
    verify: (domain: string) =>
      this.request<T.Domain & { checks?: Record<string, unknown> }>('POST', `/v1/domains/${id(domain)}/verify`, {
        repeatable: true,
      }),
    delete: (domain: string) => this.request<void>('DELETE', `/v1/domains/${id(domain)}`),
  };

  readonly webhooks = {
    /** The secret is only in this answer: keep it for verifyWebhook(). */
    create: (webhook: { url: string; events: T.WebhookEventType[] }) =>
      this.request<T.Webhook & { secret: string }>('POST', '/v1/webhooks', { body: webhook }),
    list: () => this.request<{ data: T.Webhook[] }>('GET', '/v1/webhooks'),
    update: (webhook: string, changes: { url?: string; events?: T.WebhookEventType[]; enabled?: boolean }) =>
      this.request<T.Webhook>('PATCH', `/v1/webhooks/${id(webhook)}`, { body: changes, repeatable: true }),
    delete: (webhook: string) => this.request<void>('DELETE', `/v1/webhooks/${id(webhook)}`),
    /** Sends a test event to this webhook. */
    test: (webhook: string) => this.request<T.Json>('POST', `/v1/webhooks/${id(webhook)}/test`),
    /** The old secret keeps working for 24 hours. */
    rotateSecret: (webhook: string) =>
      this.request<{ id: string; secret: string; previous_secret_expires_at: string }>(
        'POST',
        `/v1/webhooks/${id(webhook)}/rotate-secret`,
      ),
  };
}
