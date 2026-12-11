import { create } from 'zustand';
import type { ConnectorHealth } from '@nakama/contracts/connectorHealth';

/** The connectors' health flags as `/ws` last said them (`connector.health`); each change bumps `revision`, which the
 *  Spellbook tab re-reads its book on. */
interface ConnectorHealthStore {
  health: ConnectorHealth | undefined;
  revision: number;
  apply: (health: ConnectorHealth) => void;
}

export const useConnectorHealth = create<ConnectorHealthStore>((set) => ({
  health: undefined,
  revision: 0,
  apply: (health) => set((s) => ({ health, revision: s.revision + 1 })),
}));
