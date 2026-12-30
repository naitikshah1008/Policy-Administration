/** Which services are real. Simulation is refused in production unless switched on deliberately. */
export function paymentProvider(): "stripe" | "simulated" {
  if (process.env.STRIPE_SECRET_KEY) return "stripe";
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SIMULATED !== "1") {
    throw new Error("STRIPE_SECRET_KEY is not set.");
  }
  return "simulated";
}

export function emailProvider(): "resend" | "simulated" {
  return process.env.RESEND_API_KEY ? "resend" : "simulated";
}

/**
 * The app's address for links in emails. Vercel sets its own. It is never taken from a request,
 * because a forged host header could then put someone else's link in a customer's email.
 */
export function appUrl(): string | undefined {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, "");
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : undefined;
}
