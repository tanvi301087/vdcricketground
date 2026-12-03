// @ts-check
import { randomBytes } from 'node:crypto';

/** Thrown to end a request with a given response (e.g. 404, 409, 400 with field errors). */
export class HttpError extends Error {
  /** @param {number} status @param {unknown} body */
  constructor(status, body) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

/**
 * The incoming request in a simple shape. Works with Vercel's Node.js runtime and a plain Node http server.
 * Query keys are matched without regard to case, like ASP.NET model binding.
 */
export class Request {
  /** @param {import('node:http').IncomingMessage & { body?: unknown }} req */
  constructor(req) {
    this.raw = req;
    this.method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');
    // On Vercel, /api/<path> is rewritten to /api?path=<path> (see vercel.json).
    const rewritten = url.searchParams.get('path');
    this.path = '/' + (rewritten ?? url.pathname.replace(/^\/api\/?/, '')).replace(/^\/+|\/+$/g, '');
    url.searchParams.delete('path');
    /** @type {Map<string, string>} */
    this.query = new Map();
    for (const [k, v] of url.searchParams) if (!this.query.has(k.toLowerCase())) this.query.set(k.toLowerCase(), v);
    /** @type {Record<string, string>} */
    this.cookies = Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter(Boolean)
      .map((c) => [c.slice(0, c.indexOf('=')), decodeURIComponent(c.slice(c.indexOf('=') + 1))]));
    /** HTTPS as seen by the browser (Vercel terminates TLS and sets x-forwarded-proto). */
    this.isHttps = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
  }

  /** Query value or undefined; empty values count as missing. */
  q(/** @type {string} */ name) {
    const v = this.query.get(name.toLowerCase());
    return v === undefined || v === '' ? undefined : v;
  }

  header(/** @type {string} */ name) {
    const v = this.raw.headers[name.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  }

  /** The JSON body (an empty body is {}). Invalid JSON → 400 like ASP.NET. */
  async json() {
    // Vercel's Node.js runtime has usually read and parsed the body already (req.body, a getter that
    // throws on invalid JSON); a plain Node server leaves it to us.
    let preParsed;
    try {
      preParsed = this.raw.body;
    } catch {
      throw validationProblem({ $: ['The request body is not valid JSON.'] });
    }
    if (preParsed !== undefined && preParsed !== null) {
      if (typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
        if (Array.isArray(preParsed)) throw validationProblem({ $: ['The request body is not valid JSON.'] });
        return /** @type {any} */ (preParsed);
      }
      return parseJson(Buffer.isBuffer(preParsed) ? preParsed.toString('utf8') : String(preParsed));
    }
    if (this.raw.readableEnded) return {};
    const chunks = [];
    for await (const chunk of this.raw) chunks.push(chunk);
    return parseJson(Buffer.concat(chunks).toString('utf8'));
  }
}

function parseJson(/** @type {string} */ text) {
  if (!text.trim()) return {};
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw validationProblem({ $: ['The request body is not valid JSON.'] });
  }
}

/** The outgoing response: status, headers and cookies, then a JSON or file body. */
export class Response {
  /** @param {import('node:http').ServerResponse} res */
  constructor(res) {
    this.raw = res;
    /** @type {string[]} */
    this.setCookies = [];
  }

  /**
   * @param {string} name @param {string} value
   * @param {{ httpOnly?: boolean, sameSite?: 'Lax' | 'Strict', secure?: boolean, expires?: Date | null, maxAge?: number }} options
   */
  cookie(name, value, options) {
    const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
    if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`);
    if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
    if (options.secure) parts.push('Secure');
    if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
    if (options.httpOnly) parts.push('HttpOnly');
    this.setCookies.push(parts.join('; '));
  }

  /** @param {number} status @param {unknown} [body] */
  send(status, body) {
    const res = this.raw;
    res.statusCode = status;
    if (this.setCookies.length) res.setHeader('Set-Cookie', this.setCookies);
    res.setHeader('Cache-Control', 'no-store');
    if (body === undefined) {
      res.end();
      return;
    }
    const isProblem = status >= 400;
    res.setHeader('Content-Type', isProblem ? 'application/problem+json; charset=utf-8' : 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }

  /** @param {Buffer} content @param {string} contentType @param {string} fileName @param {boolean} [inline] open in the browser (PDF receipts) */
  file(content, contentType, fileName, inline = false) {
    const res = this.raw;
    res.statusCode = 200;
    if (this.setCookies.length) res.setHeader('Set-Cookie', this.setCookies);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename=${fileName}; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Length', content.length);
    res.end(content);
  }
}

// ---------------- Error responses in ASP.NET's ProblemDetails format (read by ClientApp/src/utils/errors.ts) ----------------

const traceId = () => `00-${randomBytes(16).toString('hex')}-${randomBytes(8).toString('hex')}-00`;

/** 400 with messages per field ("" = whole form), like ASP.NET's ValidationProblem. */
export const validationProblem = (/** @type {Record<string, string[]>} */ errors) => new HttpError(400, {
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1',
  title: 'One or more validation errors occurred.',
  status: 400, errors, traceId: traceId(),
});
export const notFound = () => new HttpError(404, {
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.5',
  title: 'Not found', status: 404, detail: 'The requested record was not found.', traceId: traceId(),
});
export const conflict = (/** @type {string} */ detail) => new HttpError(409, {
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.10',
  title: 'Not allowed', status: 409, detail, traceId: traceId(),
});
export const notLoggedIn = () => new HttpError(401, {
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.2',
  title: 'Not logged in', status: 401, traceId: traceId(),
});
/** The login cookie is missing or expired: 401 without a body, like ASP.NET's cookie challenge. */
export const unauthorized = () => new HttpError(401, undefined);
/** Missing or wrong CSRF token: 400 without a body, like ASP.NET's antiforgery check. */
export const badCsrf = () => new HttpError(400, undefined);
export const apiNotFound = () => new HttpError(404, {
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.5', title: 'Not found', status: 404, traceId: traceId(),
});

/** Collects validation messages per field, in the order they were added. */
export class ValidationErrors {
  constructor() {
    /** @type {Record<string, string[]>} */
    this.items = {};
  }
  add(/** @type {string} */ field, /** @type {string} */ message) {
    (this.items[field] ??= []).push(message);
  }
  get isValid() {
    return Object.keys(this.items).length === 0;
  }
  merge(/** @type {ValidationErrors} */ other) {
    for (const [field, messages] of Object.entries(other.items)) for (const m of messages) this.add(field, m);
    return this;
  }
}
