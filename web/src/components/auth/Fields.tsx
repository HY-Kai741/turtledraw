import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/cn";

export interface TextFieldProps {
  id: string;
  name: string;
  label: string;
  type?: "text" | "email" | "username";
  autoComplete?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  error?: string;
  maxLength?: number;
  inputMode?: "text" | "email" | "numeric";
  helper?: ReactNode;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}

/** Accessible labelled text input used across the auth pages. */
export function TextField({
  id,
  name,
  label,
  type = "text",
  autoComplete,
  value,
  onChange,
  placeholder,
  autoFocus,
  disabled,
  error,
  maxLength,
  inputMode,
  helper,
  onKeyDown,
}: TextFieldProps) {
  const errId = `${id}-err`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-sans text-[12px] font-medium text-mist/60">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        maxLength={maxLength}
        inputMode={inputMode}
        onKeyDown={onKeyDown}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        className={cn("field", error && "!border-heart/60")}
      />
      {error ? (
        <p id={errId} role="alert" className="mt-1 font-sans text-[12px] text-pink-300">
          {error}
        </p>
      ) : (
        helper && <p className="mt-1 font-sans text-[11px] text-mist/40">{helper}</p>
      )}
    </div>
  );
}

export interface PasswordFieldProps {
  id: string;
  name: string;
  label: string;
  autoComplete?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  error?: string;
  helper?: ReactNode;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}

/** Password input with a show/hide toggle (never stores the value anywhere but state). */
export function PasswordField({
  id,
  name,
  label,
  autoComplete,
  value,
  onChange,
  placeholder,
  autoFocus,
  disabled,
  error,
  helper,
  onKeyDown,
}: PasswordFieldProps) {
  const [show, setShow] = useState(false);
  const errId = `${id}-err`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-sans text-[12px] font-medium text-mist/60">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={show ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          onKeyDown={onKeyDown}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          className={cn("field pr-11", error && "!border-heart/60")}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? "隐藏密码" : "显示密码"}
          tabIndex={-1}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-mist/45 transition hover:text-mist"
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {error ? (
        <p id={errId} role="alert" className="mt-1 font-sans text-[12px] text-pink-300">
          {error}
        </p>
      ) : (
        helper && <p className="mt-1 font-sans text-[11px] text-mist/40">{helper}</p>
      )}
    </div>
  );
}

/** A one-time-code input honouring autocomplete="one-time-code". */
export function TotpField({
  id,
  name,
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
  disabled,
  error,
  onKeyDown,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  error?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const errId = `${id}-err`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-sans text-[12px] font-medium text-mist/60">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="text"
        autoComplete="one-time-code"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        className={cn("field font-mono tracking-[0.18em]", error && "!border-heart/60")}
      />
      {error && (
        <p id={errId} role="alert" className="mt-1 font-sans text-[12px] text-pink-300">
          {error}
        </p>
      )}
    </div>
  );
}
