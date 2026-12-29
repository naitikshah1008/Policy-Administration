/** The address the visitor is using, so they come back from checkout still signed in. */
export function originFrom(headers: Pick<Headers, "get">): string {
  const host = headers.get("host") ?? "localhost:3000";
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  return `${headers.get("x-forwarded-proto") ?? (local ? "http" : "https")}://${host}`;
}
