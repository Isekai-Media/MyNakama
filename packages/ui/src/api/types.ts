/** The persona and avatar configuration shapes, exactly as the daemon serves and accepts them. */
export type {
  PersonaCli, ResponseFormat, PersonaFilters, PersonaCooldowns, PersonaLimits, PersonaStreamerBot, PersonaMemory,
  PersonaCommand, PersonaConfig, PersonaCreatePayload, PersonaUpdatePayload,
} from '@nakama/contracts/personas';
export type { AvatarRenderConfig, AvatarConfig } from '@nakama/contracts/avatar';
