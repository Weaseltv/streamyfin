import isEqual from "lodash/isEqual";
import { useCallback, useMemo, useState } from "react";
import { NeonListMenu } from "@/components/common/NeonMenuSheet";

interface Props<T> {
  title: string;
  data: T[];
  initialValues: T[];
  set: (value: T[]) => void;
  renderItemLabel: (item: T) => string;
  multiple?: boolean;
  /** The chip's colour (the library's); the page accent by default. */
  accent?: string;
  onClose: () => void;
}

/**
 * Sheet content for FilterButton: the list menu (`NeonListMenu`), opened
 * with `showModal(..., { menu: true })`. The GlobalModal stores its content
 * as a static snapshot, so this component owns the selection state locally
 * and mirrors changes back to the caller through `set`.
 *
 * The list is virtualized: filter lists (genres, tags, years) can contain
 * thousands of entries.
 */
export const FilterSheetContent = <T,>({
  title,
  data,
  initialValues,
  set,
  renderItemLabel,
  multiple = false,
  accent,
  onClose,
}: Props<T>) => {
  const [values, setValues] = useState<T[]>(initialValues);

  const options = useMemo(
    () => data.map((item) => ({ value: item, title: renderItemLabel(item) })),
    [data, renderItemLabel],
  );

  const isSelected = useCallback(
    (item: T) => values.some((v) => isEqual(v, item)),
    [values],
  );

  const select = (item: T) => {
    const selected = isSelected(item);
    if (multiple) {
      const next = selected
        ? values.filter((v) => !isEqual(v, item))
        : values.concat(item);
      setValues(next);
      set(next);
    } else if (!selected) {
      setValues([item]);
      set([item]);
    }
  };

  return (
    <NeonListMenu<T>
      title={title}
      options={options}
      isSelected={isSelected}
      onSelect={select}
      multiple={multiple}
      accent={accent}
      onClose={onClose}
    />
  );
};
