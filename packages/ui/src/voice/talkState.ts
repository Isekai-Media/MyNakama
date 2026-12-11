import { create } from 'zustand';
import { EMPTY_TALK, type LocalAuditionState, type TalkController, type TalkSnapshot } from './talkController.ts';
import type { WakeMark } from '../components/conversationLoop.ts';

export const MAX_LOCAL_AUDITIONS = 8;
export const AUDITION_SETTLEMENT_TIMEOUT_MS = 45_000;
export const AUDITION_UNCERTAIN = 'Preview playback status lost; mic off. Restart Nakama before talking again.';
/** A failed transport is not evidence that its audio stopped. */
export class AuditionUncertainError extends Error {
  constructor() { super(AUDITION_UNCERTAIN); }
}
export interface AuditionLease { settle(): void; uncertain(): void }
/** Parent-document admission. Each request owns one lease, including before a TalkHost mounts. */
export class LocalAuditionGate {
  private settledAt: number | undefined;
  private readonly leases = new Map<symbol, { uncertain: boolean; timer: ReturnType<typeof setTimeout> }>();
  private readonly listeners = new Set<(state: LocalAuditionState) => void>();
  get current(): LocalAuditionState {
    return { busy: this.leases.size > 0, error: [...this.leases.values()].some(lease => lease.uncertain) ? AUDITION_UNCERTAIN : null,
      ...(this.settledAt === undefined ? {} : { settledAt: this.settledAt }) };
  }
  subscribe(listener: (state: LocalAuditionState) => void): () => void {
    this.listeners.add(listener); listener(this.current);
    return () => { this.listeners.delete(listener); };
  }
  begin(): AuditionLease {
    if (this.current.error || this.leases.size >= MAX_LOCAL_AUDITIONS) throw new Error(this.current.error ?? 'Wait for the voice previews to finish');
    const id = Symbol();
    const uncertain = () => {
      const lease = this.leases.get(id); if (!lease) return;
      clearTimeout(lease.timer); lease.uncertain = true; this.publish();
    };
    this.leases.set(id, { uncertain: false, timer: setTimeout(uncertain, AUDITION_SETTLEMENT_TIMEOUT_MS) });
    this.publish();
    return { uncertain, settle: () => {
      const lease = this.leases.get(id); if (!lease) return;
      clearTimeout(lease.timer); this.leases.delete(id);
      if (!this.leases.size) this.settledAt = Date.now();
      this.publish();
    } };
  }
  private publish(): void { const state = this.current; this.listeners.forEach(listener => listener(state)); }
}
const localAuditions = new LocalAuditionGate();
export const beginLocalAudition = () => localAuditions.begin();
export const subscribeLocalAuditions = (listener: (state: LocalAuditionState) => void) => localAuditions.subscribe(listener);

export const useTalk = create<TalkSnapshot>(() => EMPTY_TALK);
export const useTalkOwner = create<{ present: boolean }>(() => ({ present: false }));
let owner: TalkController | null = null;
export function bindTalk(controller: TalkController): () => void {
  owner = controller;
  useTalkOwner.setState({ present: true });
  return () => { if (owner === controller) { owner = null; useTalk.setState(EMPTY_TALK); useTalkOwner.setState({ present: false }); } };
}
export const startTalk = () => owner?.start();
export const stopTalk = () => owner?.stop();
/** Wake mode was switched in the settings: the open mic follows it (the settings toggles call this after the write). */
export const refreshTalkWake = () => owner?.refreshWake();
/** Wake mode's mark for the chat window: waiting, heard (you), listening; null with the mic off or wake off. */
export function wakeMarkOf(state: TalkSnapshot): WakeMark | null { return state.micOn ? state.view.wake ?? null : null; }

type Activity = 'say' | 'silence' | 'disconnected';
const listeners = new Set<(event: Activity) => void>();
export function reportSpeechActivity(event: Activity): void { listeners.forEach(listener => listener(event)); }
export function subscribeSpeechActivity(listener: (event: Activity) => void): () => void {
  listeners.add(listener); return () => { listeners.delete(listener); };
}
