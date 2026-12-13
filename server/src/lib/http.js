export class ApiError extends Error {
  constructor(status, message, code = 'error', details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const badRequest = (msg, details) => new ApiError(400, msg, 'bad_request', details);
export const unauthorized = (msg = 'Sign in required') => new ApiError(401, msg, 'unauthorized');
export const forbidden = (msg = 'You do not have access to this resource') => new ApiError(403, msg, 'forbidden');
export const notFound = (msg = 'Not found') => new ApiError(404, msg, 'not_found');
export const conflict = (msg, code = 'conflict') => new ApiError(409, msg, code);

export function parsePagination(query, { defaultLimit = 20, maxLimit = 100, maxPage = 100000 } = {}) {
  // Number('') is 0 and Number('abc') is NaN, while Number('1e999') is Infinity;
  // both would propagate into skip() and into the JSON echo as null. Coerce to a
  // finite, bounded integer so pagination always reports what it actually did.
  const toInt = (value, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.trunc(n);
  };
  const page = Math.min(maxPage, Math.max(1, toInt(query.page, 1)));
  const limit = Math.min(maxLimit, Math.max(1, toInt(query.limit, defaultLimit)));
  return { page, limit, skip: (page - 1) * limit };
}

export function paged(items, total, { page, limit }) {
  return {
    items,
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export const isObjectId = (v) => /^[a-f\d]{24}$/i.test(String(v || ''));
