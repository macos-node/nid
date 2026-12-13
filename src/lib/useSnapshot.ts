import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Relay runs mutate plain objects thousands of times; this publishes a copy for
 * rendering at most every ~120 ms.
 */
export function useSnapshot<T>(initial: T): [T, (make: () => T) => void, (v: T) => void] {
  const [value, setValue] = useState(initial);
  const make = useRef<(() => T) | null>(null);
  const timer = useRef(0);

  const schedule = useCallback((next: () => T) => {
    make.current = next;
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      if (make.current) setValue(make.current());
    }, 120);
  }, []);
  const replace = useCallback((v: T) => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    make.current = null;
    setValue(v);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [value, schedule, replace];
}
