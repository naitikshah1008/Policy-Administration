"use client";

import { useActionState, useState } from "react";
import { type CustomerState, createCustomer, issue } from "@/app/actions";
import { FormMessage } from "@/components/form";
import { addYear, isIsoDate } from "@/domain/dates";
import { formatCents, parseDollars } from "@/domain/money";
import {
  BUSINESS_CLASSES,
  type BusinessClass,
  LIMITS,
  type LimitOption,
  prorate,
  rateGeneralLiability,
  validateTerm,
} from "@/domain/premium";

const plain = (cents: number) => formatCents(cents).replace("$", "");

function termPremium(annual: string, start: string, end: string): string {
  const cents = parseDollars(annual);
  if (!cents || !isIsoDate(start) || !isIsoDate(end)) return "Enter dates and a premium";
  try {
    validateTerm({ start, end });
  } catch (error) {
    return error instanceof Error ? error.message : "Check the dates";
  }
  const calc = prorate(cents, { start, end }, start, end);
  return `${formatCents(calc.amountCents)} for ${calc.days} days`;
}

export function IssueForms({
  customers,
  today,
  firstRequestId,
}: {
  customers: { id: string; name: string }[];
  today: string;
  firstRequestId: string;
}) {
  const [state, run, pending] = useActionState(issue, {});
  // Sending the same form twice must not issue two policies. Changing anything makes it a new one.
  const [requestId, setRequestId] = useState(firstRequestId);
  const [customerId, setCustomerId] = useState("");
  const [customer, addCustomer, adding] = useActionState(
    async (previous: CustomerState, form: FormData) => {
      const result = await createCustomer(previous, form);
      if (result.created) {
        // Replaces any customer already chosen, so the policy goes to the one just created.
        setCustomerId(result.created.id);
        setRequestId(crypto.randomUUID());
      }
      return result;
    },
    {},
  );
  const [businessClass, setClass] = useState<BusinessClass>("restaurant");
  const [revenue, setRevenue] = useState("1,000,000");
  const [limit, setLimit] = useState<LimitOption>("1m-2m");
  const [override, setOverride] = useState<string | null>(null);
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(addYear(today));

  const revenueCents = parseDollars(revenue);
  const rated = revenueCents
    ? rateGeneralLiability({ businessClass, annualRevenueCents: revenueCents, limit })
    : null;
  const annual = override ?? (rated ? plain(rated) : "");

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[1fr_20rem]">
      <form
        action={run}
        onChange={() => setRequestId(crypto.randomUUID())}
        className="card space-y-5 p-5"
      >
        <input type="hidden" name="requestId" value={requestId} />
        <div>
          <label className="label" htmlFor="customerId">
            Customer
          </label>
          <select
            id="customerId"
            name="customerId"
            className="field"
            required
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            <option value="">Choose a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="class">
              Type of business
            </label>
            <select
              id="class"
              className="field"
              value={businessClass}
              onChange={(e) => setClass(e.target.value as BusinessClass)}
            >
              {Object.entries(BUSINESS_CLASSES).map(([key, c]) => (
                <option key={key} value={key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="revenue">
              Annual revenue ($)
            </label>
            <input
              id="revenue"
              inputMode="decimal"
              className="field"
              value={revenue}
              onChange={(e) => setRevenue(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="limit">
            General liability limit
          </label>
          <select
            id="limit"
            name="limit"
            className="field"
            value={limit}
            onChange={(e) => setLimit(e.target.value as LimitOption)}
          >
            {Object.entries(LIMITS).map(([key, l]) => (
              <option key={key} value={key}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="startDate">
              Start date
            </label>
            <input
              id="startDate"
              name="startDate"
              type="date"
              required
              className="field"
              value={startDate}
              onChange={(e) => {
                setStart(e.target.value);
                if (isIsoDate(e.target.value)) setEnd(addYear(e.target.value));
              }}
            />
          </div>
          <div>
            <label className="label" htmlFor="endDate">
              End date
            </label>
            <input
              id="endDate"
              name="endDate"
              type="date"
              required
              className="field"
              value={endDate}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="annual">
            Annual premium ($)
          </label>
          <input
            id="annual"
            name="annual"
            inputMode="decimal"
            required
            className="field"
            value={annual}
            onChange={(e) => setOverride(e.target.value)}
          />
          <p className="mt-1 text-sm text-muted">
            {override !== null && rated ? (
              <>
                The rate table suggests {formatCents(rated)}.{" "}
                <button type="button" className="underline" onClick={() => setOverride(null)}>
                  Use it
                </button>
              </>
            ) : (
              "From the rate table. You can change it."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
          <p>
            <span className="block text-sm text-muted">Customer will be charged</span>
            <strong className="money">{termPremium(annual, startDate, endDate)}</strong>
          </p>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? "Issuing…" : "Issue policy"}
          </button>
        </div>
        <FormMessage state={state} />
      </form>

      <form action={addCustomer} className="card space-y-4 p-5">
        <h2 className="font-semibold">New customer</h2>
        {[
          { name: "name", label: "Business name", type: "text" },
          { name: "contactName", label: "Contact name", type: "text" },
          { name: "email", label: "Email", type: "email" },
        ].map((f) => (
          <div key={f.name}>
            <label className="label" htmlFor={f.name}>
              {f.label}
            </label>
            <input id={f.name} name={f.name} type={f.type} required className="field" />
          </div>
        ))}
        <button type="submit" className="btn btn-quiet w-full" disabled={adding}>
          {adding ? "Creating…" : "Create customer"}
        </button>
        {customer.error && <FormMessage state={customer} />}
        {customer.created && (
          <div aria-live="polite" className="rounded-md bg-brand-tint p-3 text-sm">
            <p className="font-medium">{customer.created.name} is ready and selected.</p>
            <p className="mt-1">
              Give them these details to sign in and see their policy. The password is shown only
              once.
            </p>
            <dl className="mt-2 space-y-1">
              <div>
                <dt className="text-muted">Email</dt>
                <dd className="break-all font-mono">{customer.created.email}</dd>
              </div>
              <div>
                <dt className="text-muted">Temporary password</dt>
                <dd className="break-all font-mono">{customer.created.password}</dd>
              </div>
            </dl>
          </div>
        )}
      </form>
    </div>
  );
}
