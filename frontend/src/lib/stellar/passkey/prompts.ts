// The passkey module lives outside React. It asks its questions here, and the dialog on the page answers them.
export const DISMISSED = "The passkey prompt was closed. Nothing was signed.";
export type Choice = { kind: "open"; address: string } | { kind: "create" } | { kind: "find" };
export type Request =
  /** `act` runs inside the click, because browsers show a passkey prompt only in answer to one. */
  | { kind: "connect"; saved: string[]; act: (choice: Choice, onStep: (step: string) => void) => Promise<string>; done: (address?: string) => void }
  | { kind: "retry"; done: (again: boolean) => void };

export interface PasskeyPrompts {
  /** The chosen account, or undefined when the user closes the dialog. */
  connect(saved: string[], act: Extract<Request, { kind: "connect" }>["act"]): Promise<string | undefined>;
  /** After a closed prompt: does the user want to see it again? */
  retry(): Promise<boolean>;
}

class PromptStore implements PasskeyPrompts {
  private request: Request | undefined;
  private readonly listeners = new Set<() => void>();
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  current = () => this.request;
  private show(r: Request | undefined) { this.request = r; for (const l of this.listeners) l(); }

  connect: PasskeyPrompts["connect"] = (saved, act) => new Promise((resolve) => this.show({ kind: "connect", saved, act, done: (address) => { this.show(undefined); resolve(address); } }));
  retry = () => new Promise<boolean>((resolve) => this.show({ kind: "retry", done: (again) => { this.show(undefined); resolve(again); } }));
}
export const passkeyPrompts = new PromptStore();

/** Browsers report "cancelled", "timed out" and "no passkey here" alike. */
export const wasDismissed = (e: unknown) => ["NotAllowedError", "AbortError"].includes((e as { name?: string } | undefined)?.name ?? "");
