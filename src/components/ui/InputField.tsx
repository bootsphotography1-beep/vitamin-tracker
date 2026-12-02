import { useId, type InputHTMLAttributes } from "react";

export interface InputFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  error?: string | null;
  hint?: string;
}

/** Local implementation of the design system InputField referenced in the
 *  Figma export. Always visible label (not placeholder-only), visible focus,
 *  48px target, error text tied via aria-describedby. */
export function InputField({ label, error, hint, className = "", ...rest }: InputFieldProps) {
  const id = useId();
  const errId = `${id}-err`;
  return (
    <div className={`field ${className}`.trim()}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={`field-input${error ? " field-input-error" : ""}`}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        {...rest}
      />
      {error ? (
        <p className="field-error" id={errId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint">{hint}</p>
      ) : null}
    </div>
  );
}
