/** What a page reads off the daemon's `/ws` socket: the first message, then every event the daemon publishes. */
import type { ReplyWorkingEvent, ReplyDraftEvent, ReplySkippedEvent, ReplySentEvent, ReplyFailedEvent } from '@nakama/contracts/events';

export type {
  PersonaRuntimeState, PersonaStateEvent, PersonaLifecycleEvent, PersonaConfigEvent, SbConnectionEvent, ChatMessageEvent,
  ReplyWorkingEvent, ReplyDraftEvent, ReplySkippedEvent, ReplySentEvent, ReplyFailedEvent, AvatarDiagEvent,
  HelloMessage, WsMessage as DaemonEvent,
} from '@nakama/contracts/events';
export type { LifecycleKind, LifecycleEntry } from '@nakama/contracts/personas';
export type { ChatPlatform, ChatEvent } from '@nakama/contracts/chat';
export type { AvatarDiagEntry } from '@nakama/contracts/avatar';

/** The five steps of one reply, from the turn starting to the line posted or dropped. */
export type ReplyEvent =
  | ReplyWorkingEvent
  | ReplyDraftEvent
  | ReplySkippedEvent
  | ReplySentEvent
  | ReplyFailedEvent;
