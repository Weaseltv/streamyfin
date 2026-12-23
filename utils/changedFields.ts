/** The fields of [next] that differ from [current]; none when there is no [next]. */
export function changedFields<T extends object>(
  current: T,
  next: T | undefined,
): Partial<T> {
  if (!next) return {};
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== current[key as keyof T],
    ),
  ) as Partial<T>;
}
