'use client';
import type { Parameter } from '@hauntedcloud/engine';
import { useId, useState } from 'react';
import { displayText } from './text';

interface ParameterInputProps {
  parameter: Parameter;
  onChange: (value: string | string[]) => void;
}

const valueText = (value: Parameter['value']): string => (value === undefined ? '' : Array.isArray(value) ? value.join(', ') : value);

/** Entries of a list typed in one box: separated by commas or white space. */
export const parseList = (text: string): string[] => text.split(/[,\s]+/).filter((entry) => entry !== '');

/**
 * One input for one parameter. A value the engine suggested is prefilled, marked and editable. The text the user
 * types stays in the box; the engine's error (a rejected value) is shown next to it.
 */
export function ParameterInput({ parameter, onChange }: ParameterInputProps) {
  const id = useId();
  const [text, setText] = useState(valueText(parameter.value));
  const [typed, setTyped] = useState(false);
  const describedBy = [`${id}-d`, parameter.error ? `${id}-e` : null, parameter.suggested && !typed ? `${id}-s` : null].filter(Boolean).join(' ');
  const isList = parameter.kind === 'string-list';
  return (
    <div className="grid gap-1" data-testid={`parameter-${parameter.name}`}>
      <label htmlFor={id} className="text-sm font-semibold">
        {displayText(parameter.label)}
      </label>
      <input
        id={id}
        type="text"
        value={text}
        placeholder={parameter.placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={parameter.error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          setText(event.target.value);
          setTyped(true);
          onChange(isList ? parseList(event.target.value) : event.target.value.trim());
        }}
        className="min-h-11 rounded-md border border-border bg-surface px-3 text-sm focus:border-accent"
      />
      <p id={`${id}-d`} className="text-sm text-text-muted">
        {displayText(parameter.description)}
      </p>
      {parameter.suggested && !typed ? (
        <p id={`${id}-s`} className="text-sm" data-testid="parameter-suggested">
          Suggested from the plan: confirm this value.
        </p>
      ) : null}
      {parameter.suggestion?.note && parameter.suggested && !typed ? <p className="text-sm text-text-muted">{displayText(parameter.suggestion.note)}</p> : null}
      {parameter.choices !== undefined && parameter.choices.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="parameter-choices">
          <span className="text-sm text-text-muted">Candidates from the plan:</span>
          {parameter.choices.map((choice) => {
            const label = valueText(choice);
            return (
              <button
                key={label}
                type="button"
                className="min-h-11 rounded-md border border-border px-3 text-sm hover:border-accent"
                onClick={() => {
                  setText(label);
                  setTyped(true);
                  onChange(choice);
                }}
              >
                Use {displayText(label)}
              </button>
            );
          })}
        </div>
      ) : null}
      {parameter.error ? (
        <p id={`${id}-e`} role="alert" className="text-sm text-critical" data-testid="parameter-error">
          {displayText(parameter.error)}
        </p>
      ) : null}
    </div>
  );
}
