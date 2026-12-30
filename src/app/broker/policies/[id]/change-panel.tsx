"use client";

import { type ReactNode, useActionState, useRef, useState } from "react";
import {
  addCoverageAction,
  cancelAction,
  correctDateAction,
  type FormState,
  removeCoverageAction,
} from "@/app/actions";
import { FormMessage } from "@/components/form";
import { daysBetween, formatDate } from "@/domain/dates";
import { formatCents, parseDollars } from "@/domain/money";
import {
  ADD_ON_COVERAGES,
  type AddOnCode,
  cancelCoverage,
  coverEnds,
  prorate,
  type Term,
  validateCancellationDate,
  validateCoverageDate,
  validateRemovalDate,
} from "@/domain/premium";
import { cancelNote, priceBasis } from "@/domain/wording";

type Coverage = {
  id: string;
  code: string;
  name: string;
  annualCents: number;
  effectiveFrom: string;
  removedFrom: string | null;
  chargedCents: number;
};
type Props = {
  policyId: string;
  term: Term;
  today: string;
  balanceCents: number;
  paidCents: number;
  pendingCents: number;
  coverages: Coverage[];
};
type Row = [label: string, cents: number, detail?: string];
type Submit = { state: FormState; run: (form: FormData) => void; pending: boolean };

const TABS = {
  add: "Add coverage",
  correct: "Correct a start date",
  remove: "Remove a coverage",
  cancel: "Cancel policy",
};
type Tab = keyof typeof TABS;

const signed = (cents: number) => (cents > 0 ? `+${formatCents(cents)}` : formatCents(cents));
const balanceLabel = (cents: number) =>
  cents < 0 ? "Credit after this" : "Balance due after this";

/** The same functions price the preview and the real change, so they cannot disagree. */
function preview(build: () => { rows: Row[]; after: number; note?: string }) {
  try {
    return build();
  } catch (error) {
    return { problem: error instanceof Error ? error.message : "Check the values." };
  }
}

function Preview({ result }: { result: ReturnType<typeof preview> }) {
  if ("problem" in result) return <p className="text-muted">{result.problem}</p>;
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium text-muted">What this will do</h3>
      <dl className="space-y-2">
        {result.rows.map(([label, cents, detail]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt>
              {label}
              {detail && <span className="block text-sm text-muted">{detail}</span>}
            </dt>
            <dd className="money">{signed(cents)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-line pt-2 font-semibold">
          <dt>{balanceLabel(result.after)}</dt>
          <dd className="money">{formatCents(Math.abs(result.after))}</dd>
        </div>
      </dl>
      {result.note && <p className="mt-3 text-sm text-muted">{result.note}</p>}
    </div>
  );
}

function ChangeForm({
  submitting: { state, run, pending },
  policyId,
  result,
  submit,
  confirm,
  children,
}: {
  submitting: Submit;
  policyId: string;
  result: ReturnType<typeof preview>;
  submit: string;
  /** Asks first, for changes that cannot be undone. */
  confirm?: { title: string; body: string; yes: string; no: string };
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmed = useRef(false);
  return (
    <form
      ref={form}
      action={run}
      onSubmit={(event) => {
        if (confirm && !confirmed.current) {
          event.preventDefault();
          dialog.current?.showModal();
        }
        confirmed.current = false;
      }}
      className="grid gap-8 p-5 md:grid-cols-2"
    >
      <input type="hidden" name="policyId" value={policyId} />
      <div className="space-y-4">{children}</div>
      <div className="flex flex-col justify-between gap-5">
        <Preview result={result} />
        <div>
          <button
            type="submit"
            className={`btn ${confirm ? "btn-danger" : "btn-primary"}`}
            disabled={pending || "problem" in result}
          >
            {pending ? "Saving…" : submit}
          </button>
          <FormMessage state={state} />
        </div>
      </div>
      {confirm && (
        <dialog
          ref={dialog}
          aria-labelledby="confirm-title"
          className="m-auto w-full max-w-md rounded-lg border border-line p-6 text-ink backdrop:bg-ink/40"
        >
          <h3 id="confirm-title" className="text-lg font-semibold">
            {confirm.title}
          </h3>
          <p className="mt-2">{confirm.body}</p>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <button type="button" className="btn btn-quiet" onClick={() => dialog.current?.close()}>
              {confirm.no}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                dialog.current?.close();
                confirmed.current = true;
                form.current?.requestSubmit();
              }}
            >
              {confirm.yes}
            </button>
          </div>
        </dialog>
      )}
    </form>
  );
}

function AddForm({
  policyId,
  term,
  today,
  balanceCents,
  coverages,
  submitting,
}: Props & { submitting: Submit }) {
  const available = (Object.keys(ADD_ON_COVERAGES) as AddOnCode[]).filter(
    (code) => !coverages.some((c) => c.code === code),
  );
  const [code, setCode] = useState(available[0]);
  const [annual, setAnnual] = useState<string | null>(null);
  const [date, setDate] = useState(today > term.start && today < term.end ? today : term.start);
  // After adding a coverage it leaves the list, so fall back to the next one.
  const chosen = code && available.includes(code) ? code : available[0];
  if (!chosen) return <p className="p-5 text-muted">There is no other coverage to add.</p>;
  const premium = annual ?? formatCents(ADD_ON_COVERAGES[chosen].annualCents).replace("$", "");
  const result = preview(() => {
    const cents = parseDollars(premium);
    if (!cents) throw new Error("Enter an annual premium.");
    validateCoverageDate(term, date);
    const calc = prorate(cents, term, date, term.end);
    return {
      rows: [
        ["Balance now", balanceCents],
        [ADD_ON_COVERAGES[chosen].label, calc.amountCents, priceBasis(calc)],
      ],
      after: balanceCents + calc.amountCents,
    };
  });
  return (
    <ChangeForm submitting={submitting} policyId={policyId} result={result} submit="Add coverage">
      <div>
        <label className="label" htmlFor="code">
          Coverage
        </label>
        <select
          id="code"
          name="code"
          className="field"
          value={chosen}
          onChange={(e) => {
            setCode(e.target.value as AddOnCode);
            setAnnual(null);
          }}
        >
          {available.map((key) => (
            <option key={key} value={key}>
              {ADD_ON_COVERAGES[key].label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="add-annual">
          Annual premium ($)
        </label>
        <input
          id="add-annual"
          name="annual"
          inputMode="decimal"
          className="field"
          value={premium}
          onChange={(e) => setAnnual(e.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="add-date">
          Takes effect
        </label>
        <input
          id="add-date"
          name="effectiveFrom"
          type="date"
          required
          className="field"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
    </ChangeForm>
  );
}

/** What can be corrected or removed: added coverage that is still in place. */
const addedCoverages = (coverages: Coverage[]) =>
  coverages.filter((c) => c.code !== "general-liability" && !c.removedFrom);

function CorrectForm({
  policyId,
  term,
  balanceCents,
  coverages,
  submitting,
}: Props & { submitting: Submit }) {
  const choices = addedCoverages(coverages);
  const [id, setId] = useState(choices[0]?.id);
  const coverage = choices.find((c) => c.id === id) ?? choices[0];
  const [date, setDate] = useState(coverage?.effectiveFrom ?? "");
  if (!coverage) {
    return (
      <p className="p-5 text-muted">
        Only added coverage can be corrected, and this policy has none in place.
      </p>
    );
  }
  const result = preview(() => {
    validateCoverageDate(term, date);
    if (date === coverage.effectiveFrom) throw new Error("Choose the date coverage really began.");
    const calc = prorate(coverage.annualCents, term, date, term.end);
    const shift = daysBetween(date, coverage.effectiveFrom);
    const days = Math.abs(shift);
    return {
      rows: [
        ["Balance now", balanceCents],
        [
          "Reverse the current charge",
          -coverage.chargedCents,
          `From ${formatDate(coverage.effectiveFrom)}`,
        ],
        ["Charge from the correct date", calc.amountCents, priceBasis(calc)],
      ],
      after: balanceCents - coverage.chargedCents + calc.amountCents,
      note: `Coverage begins ${days} ${days === 1 ? "day" : "days"} ${shift > 0 ? "earlier" : "later"}. The original charge stays on the statement.`,
    };
  });
  return (
    <ChangeForm
      submitting={submitting}
      policyId={policyId}
      result={result}
      submit="Save correction"
    >
      <div>
        <label className="label" htmlFor="coverageId">
          Coverage
        </label>
        <select
          id="coverageId"
          name="coverageId"
          className="field"
          value={coverage.id}
          onChange={(e) => {
            setId(e.target.value);
            setDate(choices.find((c) => c.id === e.target.value)?.effectiveFrom ?? "");
          }}
        >
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-sm text-muted">
          Recorded from {formatDate(coverage.effectiveFrom)}
        </p>
      </div>
      <div>
        <label className="label" htmlFor="correct-date">
          Correct start date
        </label>
        <input
          id="correct-date"
          name="effectiveFrom"
          type="date"
          required
          className="field"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <Reason id="correct-reason" hint="The customer sees this." />
    </ChangeForm>
  );
}

const daysUsed = (days: number) => `${days} ${days === 1 ? "day" : "days"} used`;

function RemoveForm({
  policyId,
  term,
  today,
  balanceCents,
  coverages,
  submitting,
}: Props & { submitting: Submit }) {
  const choices = addedCoverages(coverages);
  const startOn = (c?: Coverage) =>
    c && today > c.effectiveFrom && today < term.end ? today : (c?.effectiveFrom ?? "");
  const [id, setId] = useState(choices[0]?.id);
  const coverage = choices.find((c) => c.id === id) ?? choices[0];
  const [date, setDate] = useState(startOn(coverage));
  if (!coverage) {
    return (
      <div className="p-5">
        <p className="text-muted">
          Only added coverage can be removed, and this policy has none in place. To end general
          liability, cancel the policy.
        </p>
        <FormMessage state={submitting.state} />
      </div>
    );
  }
  const result = preview(() => {
    validateRemovalDate(term, coverage.effectiveFrom, date);
    const calc = cancelCoverage(coverage, term, date);
    const after = balanceCents - calc.returnCents;
    return {
      rows: [
        ["Balance now", balanceCents],
        [`${coverage.name}, unused`, -calc.returnCents, daysUsed(calc.earned.days)],
      ],
      after,
      note: `The rest of the policy stays in place.${after < 0 ? " The credit stays on the account until you refund it." : ""}`,
    };
  });
  return (
    <ChangeForm
      submitting={submitting}
      policyId={policyId}
      result={result}
      submit="Remove coverage"
      confirm={{
        title: `Remove ${coverage.name.toLowerCase()}?`,
        body:
          "problem" in result
            ? result.problem
            : `This coverage ends ${formatDate(date)}. ${result.note} This cannot be undone.`,
        yes: "Yes, remove coverage",
        no: "Keep coverage",
      }}
    >
      <div>
        <label className="label" htmlFor="remove-id">
          Coverage
        </label>
        <select
          id="remove-id"
          name="coverageId"
          className="field"
          value={coverage.id}
          onChange={(e) => {
            setId(e.target.value);
            setDate(startOn(choices.find((c) => c.id === e.target.value)));
          }}
        >
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-sm text-muted">
          In place from {formatDate(coverage.effectiveFrom)}
        </p>
      </div>
      <div>
        <label className="label" htmlFor="remove-date">
          Coverage ends
        </label>
        <input
          id="remove-date"
          name="effectiveDate"
          type="date"
          required
          className="field"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <Reason id="remove-reason" hint="The customer sees this. Removing cannot be undone." />
    </ChangeForm>
  );
}

function CancelForm({
  policyId,
  term,
  today,
  balanceCents,
  paidCents,
  pendingCents,
  coverages,
  submitting,
}: Props & { submitting: Submit }) {
  const [date, setDate] = useState(today > term.start && today < term.end ? today : term.start);
  const result = preview(() => {
    validateCancellationDate(term, date);
    const rows = coverages.flatMap((c): Row[] => {
      const calc = cancelCoverage(c, term, coverEnds(term, date, c.removedFrom));
      // Its unused premium went back when it was removed.
      if (c.removedFrom && calc.returnCents === 0) return [];
      return [[`${c.name}, unused`, -calc.returnCents, daysUsed(calc.earned.days)]];
    });
    const after = rows.reduce((sum, [, cents]) => sum + cents, balanceCents);
    return {
      rows: [["Balance now", balanceCents] as Row, ...rows],
      after,
      note: cancelNote({ afterCents: after, paidCents, pendingCents }),
    };
  });
  return (
    <ChangeForm
      submitting={submitting}
      policyId={policyId}
      result={result}
      submit="Cancel policy"
      confirm={{
        title: "Cancel this policy?",
        body:
          "problem" in result
            ? result.problem
            : `Cover ends ${formatDate(date)}. ${result.note} This cannot be undone.`,
        yes: "Yes, cancel policy",
        no: "Keep policy",
      }}
    >
      <div>
        <label className="label" htmlFor="cancel-date">
          Cover ends
        </label>
        <input
          id="cancel-date"
          name="effectiveDate"
          type="date"
          required
          className="field"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <Reason id="cancel-reason" hint="The customer sees this. Cancelling cannot be undone." />
    </ChangeForm>
  );
}

function useSubmit(action: (state: FormState, form: FormData) => Promise<FormState>): Submit {
  const [state, run, pending] = useActionState(action, {});
  return { state, run, pending };
}

function Reason({ id, hint }: { id: string; hint: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        Reason
      </label>
      <input id={id} name="reason" required maxLength={200} className="field" />
      <p className="mt-1 text-sm text-muted">{hint}</p>
    </div>
  );
}

export function ChangePanel(props: Props) {
  const [tab, setTab] = useState<Tab>("add");
  // Held here so a confirmation survives the form reset below.
  const add = useSubmit(addCoverageAction);
  const correct = useSubmit(correctDateAction);
  const remove = useSubmit(removeCoverageAction);
  const cancel = useSubmit(cancelAction);
  // Remount a form when the policy changes, so it starts from the new figures.
  const version = props.coverages.map((c) => c.id + c.effectiveFrom + c.removedFrom).join();
  return (
    <div className="card">
      <div className="flex flex-wrap gap-1 border-b border-line p-2">
        {(Object.keys(TABS) as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={`btn ${tab === key ? "bg-brand-tint text-brand" : "hover:bg-paper"}`}
          >
            {TABS[key]}
          </button>
        ))}
      </div>
      {tab === "add" && <AddForm key={version} {...props} submitting={add} />}
      {tab === "correct" && <CorrectForm key={version} {...props} submitting={correct} />}
      {tab === "remove" && <RemoveForm key={version} {...props} submitting={remove} />}
      {tab === "cancel" && <CancelForm key={version} {...props} submitting={cancel} />}
    </div>
  );
}
