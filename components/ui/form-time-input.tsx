"use client";

import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";
import { TimeInput } from "./time-input";

/**
 * TimeInput wired to react-hook-form. TimeInput keeps its own digit state, so it
 * has to be given `value` + `onChange` (Controller) — spreading `register(...)`
 * on it leaves it uncontrolled: defaults, `reset()` and `setValue()` write the
 * DOM node directly and the next re-render blanks the field again.
 */
export function FormTimeInput<T extends FieldValues>({ control, name }: { control: Control<T>; name: Path<T> }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <TimeInput
          ref={field.ref}
          name={field.name}
          value={(field.value as string | undefined) ?? ""}
          onChange={(e) => field.onChange(e.target.value)}
          onBlur={field.onBlur}
        />
      )}
    />
  );
}
