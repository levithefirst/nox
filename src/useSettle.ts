import { useCallback, useEffect, useRef, useState } from "react";

/** A short "just finished" window. UI state only: nothing here talks to the server. */
export function useSettle(ms: number) {
  const [settling, setSettling] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const settle = useCallback(() => {
    setSettling(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSettling(false), ms);
  }, [ms]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [settling, settle] as const;
}
