import { useEffect, useState } from 'react';

/** True when the media query matches. Always false on the server and on the first client render. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = (): void => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** The wide layout starts at the Tailwind `xl` breakpoint. */
export const WIDE_QUERY = '(min-width: 1280px)';
