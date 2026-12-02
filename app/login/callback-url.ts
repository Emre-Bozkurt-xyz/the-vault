/**
 * Where the login page sends a user after signing in. Only same-origin paths
 * are allowed, to avoid an open redirect: it must start with a single `/`, and
 * may not contain a backslash or control character, because browsers treat
 * `/\host` like `//host` and drop tabs and newlines when parsing a URL.
 */
export function sanitizeCallbackUrl(value: unknown, fallback = "/dashboard"): string {
  if (
    typeof value === "string" &&
    value.length <= 2048 &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !/[\\\u0000-\u001f\u007f]/.test(value)
  ) {
    return value;
  }

  return fallback;
}
