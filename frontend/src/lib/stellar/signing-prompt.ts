// Wallets built into this app have no window of their own. Before one signs it asks here, and the dialog on the page answers.
import { review, type Review } from "./signing-review";

export const DECLINED = "You cancelled this transaction. Nothing was signed.";
export type ConfirmSigning = (what: Review) => Promise<boolean>;
type Request = { what: Review; answer: (yes: boolean) => void };

export class SigningPrompts {
  private request: Request | undefined;
  private readonly listeners = new Set<() => void>();
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  current = () => this.request;
  private show(r: Request | undefined) { this.request = r; for (const l of this.listeners) l(); }

  ask: ConfirmSigning = (what) => new Promise((resolve) => {
    this.request?.answer(false); // A question nobody can see any more is a no.
    const request: Request = { what, answer: (yes) => { if (this.request === request) this.show(undefined); resolve(yes); } };
    this.show(request);
  });
}
export const signingPrompts = new SigningPrompts();

/** Throws unless the user agrees to exactly this transaction. */
export async function confirmed(xdr: string, owner: string, confirm: ConfirmSigning) {
  if (!await confirm(review(xdr, owner))) throw new Error(DECLINED);
}
