import { useEffect, useRef, useState } from 'react';
import { connectMicControl, UNKNOWN_MIC, type MicControl, type MicPress } from './micStatus.ts';

export function useMicControl(enabled: boolean) {
  const [status, setStatus] = useState(UNKNOWN_MIC);
  const control = useRef<MicControl | null>(null);
  useEffect(() => {
    if (!enabled) return;
    try { control.current = connectMicControl(setStatus); }
    catch { setStatus(UNKNOWN_MIC); }
    return () => { control.current?.close(); control.current = null; };
  }, [enabled]);
  return { status, request: (action: 'start' | 'stop', press: MicPress) => control.current?.request(action, press) ?? false };
}
