import { create } from 'zustand';
import type { DaemonHealth } from '../api/health.ts';

export type DaemonState = 'connecting' | 'connected' | 'disconnected';

interface ConnectionStore {
  daemon: DaemonState;
  health: DaemonHealth | null;
  lastError: string | null;
  setDaemon: (state: DaemonState) => void;
  setHealth: (health: DaemonHealth) => void;
  setError: (msg: string) => void;
}

export const useConnection = create<ConnectionStore>((set) => ({
  daemon: 'connecting',
  health: null,
  lastError: null,
  setDaemon: (state) => set({ daemon: state }),
  setHealth: (health) => set({ health, daemon: 'connected', lastError: null }),
  setError: (msg) => set({ daemon: 'disconnected', lastError: msg }),
}));
