import debounce from "lodash/debounce";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/** Debounce typing, while letting Search / chips / URL params submit immediately. */
export function useSearchQuery(
  text: string,
  { delay = 200, minimumLength = 1 } = {},
) {
  const [query, setQuery] = useState("");
  const immediateRef = useRef<string | null>(null);
  const updateQuery = useMemo(() => debounce(setQuery, delay), [delay]);

  useEffect(() => {
    const trimmed = text.trim();
    if (immediateRef.current !== null && immediateRef.current === trimmed) {
      immediateRef.current = null;
      updateQuery.cancel();
      setQuery(trimmed);
      return;
    }
    immediateRef.current = null;
    if (trimmed.length < minimumLength) {
      setQuery("");
    } else {
      updateQuery(trimmed);
    }
    return () => updateQuery.cancel();
  }, [text, minimumLength, updateQuery]);

  const submit = useCallback(() => {
    const trimmed = text.trim();
    immediateRef.current = trimmed;
    updateQuery.cancel();
    // Explicit submission still supports one-letter titles such as "M".
    setQuery(trimmed);
  }, [text, updateQuery]);

  const submitImmediate = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      immediateRef.current = trimmed;
      updateQuery.cancel();
      setQuery(trimmed);
    },
    [updateQuery],
  );

  return { query, submit, submitImmediate };
}
