/**
 * The streamer setup's test session (A2's Q3): a user who is not set up as a streamer sets streamer mode up
 * later, from Settings. While they are in the setup, the daemon opens the Streamer.bot connection for the test alone
 * (`ProfileService` runs that one module beside the user's own set), and closes it again when the setup is finished
 * or left. Memory only: nothing here is ever written, so a restart always starts closed.
 *
 * The lease: a setup that is left without a word (the window closed mid-setup) closes on its own once nothing has
 * asked the setup's routes for `SETUP_TRIAL_LEASE_MS`.
 */

/** What a passing test saw: Streamer.bot connected (`chat`), or OBS showing the overlay (`obs`). */
type TrialProof = 'chat' | 'obs';

/** Long enough to read a step and type a password; the setup's own polls keep it open while it is on screen. */
export const SETUP_TRIAL_LEASE_MS = 3 * 60_000;

type Listener = (open: boolean) => void | Promise<void>;

export class SetupTrial {
  private opened = false;
  private readonly proofs = new Set<TrialProof>();
  private readonly listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly leaseMs: number = SETUP_TRIAL_LEASE_MS) {}

  isOpen(): boolean {
    return this.opened;
  }

  /** The proofs seen while open, in a fixed order. */
  passed(): TrialProof[] {
    return (['chat', 'obs'] as const).filter((p) => this.proofs.has(p));
  }

  /** Open (or keep open) the test session; resolves once every listener has applied it. */
  async open(): Promise<void> {
    this.renew();
    if (this.opened) return;
    this.opened = true;
    await this.notify();
  }

  /** The setup is still asking: the lease starts again. Nothing while closed. */
  touch(): void {
    if (this.opened) this.renew();
  }

  /** A passing test, counted only while the session is open. */
  prove(proof: TrialProof): void {
    if (this.opened) this.proofs.add(proof);
  }

  /** Close the session and forget its proofs; resolves once every listener has applied it. */
  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.proofs.clear();
    if (!this.opened) return;
    this.opened = false;
    await this.notify();
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private renew(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.close(), this.leaseMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private async notify(): Promise<void> {
    await Promise.all([...this.listeners].map((l) => Promise.resolve().then(() => l(this.opened)).catch(() => undefined)));
  }
}
