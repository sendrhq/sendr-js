// Field names are the API's own: https://sendr.app/api.md

export type Json = Record<string, unknown>;
export type Page<T> = { data: T[]; next_cursor: string | null };
export type Stream = 'transactional' | 'marketing';

export type Attachment = {
  filename: string;
  /** The file itself (a Buffer or Uint8Array), or a string that is already base64. */
  content: Uint8Array | string;
  /** Like application/pdf. Guessed from the file name when left out. */
  content_type?: string;
  /** For an image inside the html: `<img src="cid:logo">` shows the file with content_id "logo". */
  content_id?: string;
};

type Common = {
  /** "Name <you@yourdomain.com>" or "you@yourdomain.com", on a domain you verified. */
  from: string;
  reply_to?: string | string[];
  headers?: Record<string, string>;
  tags?: Record<string, string>;
  stream?: Stream;
  sub_account_id?: string;
  /** ISO 8601 with a timezone, like 2027-01-15T09:00:00Z, at most 30 days ahead. A Date works too. */
  scheduled_at?: string | Date;
  track_opens?: boolean;
  track_clicks?: boolean;
};

export type BatchEmail = Common & {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject?: string;
  html?: string;
  text?: string;
  /** Template id or alias, instead of subject, html and text. */
  template_id?: string;
  /** Values for the template. */
  data?: Json;
};
export type SendEmail = BatchEmail & {
  /** At most 20 files, and 10 MB for the whole email once encoded. */
  attachments?: Attachment[];
};

export type EmailStatus = 'scheduled' | 'queued' | 'sending' | 'sent' | 'failed' | 'suppressed' | 'canceled';
export type Delivery = 'delivered' | 'bounced' | 'complained';
export type Queued = { id: string; status: EmailStatus };
export type Scheduled = { id: string; status: string; scheduled_at: string };

export type Email = {
  id: string;
  stream: Stream;
  status: EmailStatus;
  from_address: string;
  from_name: string | null;
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  reply_to: string[];
  subject: string;
  tags: Record<string, string>;
  sub_account_id: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  delivery: Delivery | null;
  delivery_at: string | null;
  scheduled_at: string | null;
  track_opens: boolean;
  track_clicks: boolean;
  template_id: string | null;
  template_version: number | null;
  attachments: Json[];
};
export type EmailDetail = Email & {
  html: string | null;
  text: string | null;
  events: { type: string; data: unknown; at: string }[];
};

export type Domain = {
  id: string;
  name: string;
  status: string;
  dkim_selector: string;
  mail_from_subdomain: string;
  last_checked_at: string | null;
  failing_since: string | null;
  verified_at: string | null;
  shared: boolean;
  created_at: string;
  /** What to add at your DNS provider. */
  records: { purpose: string; type: string; name: string; value: string; required: boolean }[];
};

export type Consent = 'subscribed' | 'not_subscribed' | 'unsubscribed' | 'pending';
export type OptInLevel = 'single' | 'confirmed' | 'unknown';
export type ContactInput = {
  email?: string;
  phone?: string;
  external_id?: string;
  first_name?: string;
  last_name?: string;
  properties?: Json;
  email_consent?: Consent;
  email_opt_in_level?: OptInLevel;
  sms_consent?: Consent;
  sms_opt_in_level?: OptInLevel;
  consent_at?: string;
  consent_evidence?: Json;
};
export type Contact = {
  id: string;
  email: string | null;
  phone: string | null;
  external_id: string | null;
  first_name: string | null;
  last_name: string | null;
  properties: Json;
  email_consent: Consent;
  email_opt_in_level: OptInLevel | null;
  email_consent_at: string | null;
  sms_consent: Consent;
  sms_opt_in_level: OptInLevel | null;
  sms_consent_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Event = {
  /** Like order_placed. */
  name: string;
  contact: { id?: string; email?: string; external_id?: string; phone?: string };
  properties?: Json;
  /** A repeat with the same key is accepted and ignored. Made for you when left out. */
  idempotency_key?: string;
};

export type TemplateInput = {
  name: string;
  alias?: string;
  subject: string;
  html?: string;
  text?: string;
  design?: Json;
};
export type Template = {
  id: string;
  name: string;
  alias: string | null;
  version: number;
  subject: string;
  html: string | null;
  text: string | null;
  design: Json | null;
  created_at: string;
  updated_at: string;
  /** The names used in it, like first_name. */
  variables: string[];
};

export type Segment = { id: string; name: string; filter: Json; created_at: string; updated_at: string };

export type SendBroadcast = Common & {
  subject?: string;
  html?: string;
  text?: string;
  template_id?: string;
  /** Exactly who gets it: everyone subscribed, a segment, a filter, or your own list of recipients. */
  audience?: 'subscribed';
  segment_id?: string;
  filter?: Json;
  recipients?: { email: string; track?: boolean; data?: Json }[];
  ab_test?: { subject: string; test_percent?: number; wait_hours?: number; winner_by?: 'clicks' | 'opens' };
};

export type Suppression = { email: string; scope: 'marketing' | 'all'; reason: string; source: string; created_at: string };

export type WebhookEventType =
  | 'email.sent'
  | 'email.delivered'
  | 'email.bounced'
  | 'email.complained'
  | 'email.failed'
  | 'email.suppressed'
  | 'email.opened'
  | 'email.clicked'
  | 'contact.unsubscribed'
  | 'account.warning'
  | 'account.paused'
  | 'webhook.disabled'
  | 'domain.failed';
export type Webhook = {
  id: string;
  url: string;
  events: WebhookEventType[];
  enabled: boolean;
  disabled_reason: string | null;
  failing_since: string | null;
  created_at: string;
};
export type WebhookEvent = { type: WebhookEventType | 'webhook.test'; timestamp: string; data: Json };
