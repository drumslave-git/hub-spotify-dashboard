// The settings page's building blocks: a titled card, a labelled field with
// its hint and its fault, and an on/off switch.
import type { ReactNode } from 'react';

export function Section({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  const id = 'section-' + title.toLowerCase().replace(/[^a-z]+/g, '-');
  return (
    <section aria-labelledby={id} className="rounded-3xl border border-line bg-panel p-5 sm:p-7">
      <h2 id={id} className="text-[1.375rem] font-semibold tracking-[-0.01em]">{title}</h2>
      {about && <p className="mt-1 text-muted">{about}</p>}
      <div className="mt-5 flex flex-col gap-6">{children}</div>
    </section>
  );
}

/** What a field's control needs to be tied to its label, hint and fault. */
export interface Ties { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }

/** A label above its control, with a hint under it, the fault the server (or
 *  the page) found, and a way back to the value from .env once it differs. */
export function Field({ name, label, hint, fault, back, children }: {
  name: string; label: string; hint?: string; fault?: string;
  back?: { to: string; go: () => void } | null;
  children: (ties: Ties) => ReactNode;
}) {
  const id = 'field-' + name;
  const described = [hint && id + '-hint', fault && id + '-fault'].filter(Boolean).join(' ');
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">{label}</label>
      {children({ id, ...(described && { 'aria-describedby': described }), ...(fault && { 'aria-invalid': true as const }) })}
      {fault && <p id={id + '-fault'} className="text-[0.9375rem] text-[#ff9a8d]">{label} {fault}.</p>}
      {hint && <p id={id + '-hint'} className="text-[0.9375rem] text-muted">{hint}</p>}
      {back && <Back {...back} />}
    </div>
  );
}

/** Puts a setting back to what .env (or the dashboard itself) starts it as. */
export function Back({ to, go }: { to: string; go: () => void }) {
  return (
    <button type="button" onClick={go}
            className="-my-1 min-h-11 self-start rounded-lg py-2 text-left text-[0.9375rem] text-cool underline underline-offset-4 hover:text-fg">
      Back to {to}
    </button>
  );
}

/** One thing that is on or off: its name and what it does on the left, the
 *  switch on the right, the whole row pressable. */
export function Switch({ name, label, hint, on, set }: {
  name: string; label: string; hint?: string; on: boolean; set: (on: boolean) => void;
}) {
  const id = 'field-' + name;
  return (
    <label htmlFor={id} className="flex min-h-12 cursor-pointer items-center gap-4">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        {hint && <span id={id + '-hint'} className="mt-0.5 block text-[0.9375rem] text-muted">{hint}</span>}
      </span>
      {/* `switch` is the standard attribute (Safari draws it); the role says
          the same to every other browser. */}
      <input id={id} name={name} type="checkbox" role="switch" className="switch" {...({ switch: '' } as object)}
             checked={on} onChange={(event) => set(event.target.checked)}
             aria-describedby={hint ? id + '-hint' : undefined} />
    </label>
  );
}

/** A line of the status list: what it is about, and how it stands. */
export function Row({ label, bad, children }: { label: string; bad?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-3 last:border-b-0 sm:flex-row sm:gap-4">
      <dt className="flex-none text-muted sm:w-44">{label}</dt>
      <dd className={bad ? 'min-w-0 text-warm' : 'min-w-0'}>{children}</dd>
    </div>
  );
}
