import { FormEvent, useEffect, useRef, useState } from 'react';
import { HumanFieldUpdate, IntakeFieldState, saveHumanField } from '../services/intake';
import {
  isoToSubmissionDate,
  maskSubmissionDate,
  submissionDateToIso,
} from '../services/submissionDate';

type Props = {
  sessionId: string;
  fields: IntakeFieldState[];
  onSaved: (update: HumanFieldUpdate) => void;
  disabled?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
};

const DATE_ERROR = 'Enter a valid Date of Submission as DD-MM-YYYY, for example 05-05-1977.';

const FIELD_KEYS = {
  accepted: 'declaration_accepted',
  signature: 'submitter_signature',
  date: 'date_of_submission',
  notes: 'reviewer_notes',
} as const;

function savedValues(fields: IntakeFieldState[]): Map<string, string> {
  return new Map(fields.map((field) => [field.field_key, field.value ?? '']));
}

export function HumanDeclarations({
  sessionId,
  fields,
  onSaved,
  disabled = false,
  onDirtyChange,
  onBusyChange,
}: Props) {
  const initialValues = savedValues(fields);
  const [accepted, setAccepted] = useState(
    initialValues.get(FIELD_KEYS.accepted) === 'true',
  );
  const [signature, setSignature] = useState(initialValues.get(FIELD_KEYS.signature) ?? '');
  const [date, setDate] = useState(isoToSubmissionDate(initialValues.get(FIELD_KEYS.date) ?? ''));
  const [notes, setNotes] = useState(initialValues.get(FIELD_KEYS.notes) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dateError, setDateError] = useState('');
  const previousValues = useRef(initialValues);
  const datePicker = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const dirty =
    accepted !== (initialValues.get(FIELD_KEYS.accepted) === 'true') ||
    signature !== (initialValues.get(FIELD_KEYS.signature) ?? '') ||
    date !== isoToSubmissionDate(initialValues.get(FIELD_KEYS.date) ?? '') ||
    notes !== (initialValues.get(FIELD_KEYS.notes) ?? '');

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    const currentValues = savedValues(fields);
    const previous = previousValues.current;
    if (currentValues.get(FIELD_KEYS.accepted) !== previous.get(FIELD_KEYS.accepted)) {
      setAccepted(currentValues.get(FIELD_KEYS.accepted) === 'true');
    }
    if (currentValues.get(FIELD_KEYS.signature) !== previous.get(FIELD_KEYS.signature)) {
      setSignature(currentValues.get(FIELD_KEYS.signature) ?? '');
    }
    if (currentValues.get(FIELD_KEYS.date) !== previous.get(FIELD_KEYS.date)) {
      setDate(isoToSubmissionDate(currentValues.get(FIELD_KEYS.date) ?? ''));
      setDateError('');
    }
    if (currentValues.get(FIELD_KEYS.notes) !== previous.get(FIELD_KEYS.notes)) {
      setNotes(currentValues.get(FIELD_KEYS.notes) ?? '');
    }
    previousValues.current = currentValues;
  }, [fields]);

  async function saveDeclaration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saving.current) return;
    const isoDate = submissionDateToIso(date);
    if (!isoDate) {
      setDateError(DATE_ERROR);
      return;
    }
    setDateError('');
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const updates = await Promise.allSettled([
        saveHumanField(sessionId, FIELD_KEYS.accepted, accepted),
        saveHumanField(sessionId, FIELD_KEYS.signature, signature),
        saveHumanField(sessionId, FIELD_KEYS.date, isoDate),
      ]);
      if (!mounted.current) return;
      for (const result of updates) {
        if (result.status === 'fulfilled') onSaved(result.value);
      }
      if (updates.some((result) => result.status === 'rejected')) {
        setError('Your declaration could not be fully saved. Please try again.');
      }
    } catch {
      if (mounted.current) setError('Your declaration could not be saved. Please try again.');
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function openDatePicker() {
    const picker = datePicker.current;
    if (!picker) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
      picker.click();
    }
  }

  async function saveNotes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const update = await saveHumanField(sessionId, FIELD_KEYS.notes, notes);
      if (mounted.current) onSaved(update);
    } catch {
      if (mounted.current) setError('Your reviewer notes could not be saved. Please try again.');
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <section className="human-declarations" aria-labelledby="human-declarations-title">
      <div className="human-declarations-heading">
        <p className="eyebrow">YOUR ENTRY</p>
        <h2 id="human-declarations-title">Declaration</h2>
      </div>
      <form className="human-declaration-form" onSubmit={saveDeclaration}>
        <label className="declaration-check">
          <input
            type="checkbox"
            required
            checked={accepted}
            disabled={disabled || busy}
            onChange={(event) => setAccepted(event.target.checked)}
          />
          <span>Declaration Accepted</span>
        </label>
        <label className="human-field-label" htmlFor="submitter-signature">Submitter Signature</label>
        <input
          id="submitter-signature"
          className="human-field-input"
          type="text"
          autoComplete="name"
          required
          value={signature}
          disabled={disabled || busy}
          onChange={(event) => setSignature(event.target.value)}
        />
        <label className="human-field-label" htmlFor="date-of-submission">Date of Submission</label>
        <div className="date-field">
          <input
            id="date-of-submission"
            className="human-field-input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="DD-MM-YYYY"
            maxLength={10}
            required
            value={date}
            aria-invalid={dateError ? true : undefined}
            aria-describedby={dateError ? 'date-of-submission-error' : undefined}
            disabled={disabled || busy}
            onChange={(event) => {
              const next = maskSubmissionDate(event.target.value);
              setDate(next);
              if (dateError && submissionDateToIso(next)) setDateError('');
            }}
            onBlur={() => setDateError(date && !submissionDateToIso(date) ? DATE_ERROR : '')}
          />
          <input
            ref={datePicker}
            className="date-field-native"
            type="date"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="date-of-submission-picker"
            min="1900-01-01"
            value={submissionDateToIso(date) ?? ''}
            disabled={disabled || busy}
            onChange={(event) => {
              setDate(isoToSubmissionDate(event.target.value));
              setDateError('');
            }}
          />
          <button
            className="date-field-button"
            type="button"
            aria-label="Open calendar"
            title="Choose from calendar"
            disabled={disabled || busy}
            onClick={openDatePicker}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3V2Zm12 8H5v9h14v-9ZM5 8h14V6H5v2Zm2 4h2v2H7v-2Zm4 0h2v2h-2v-2Zm4 0h2v2h-2v-2Z"
              />
            </svg>
          </button>
        </div>
        {dateError && (
          <p id="date-of-submission-error" className="human-field-error" role="alert">{dateError}</p>
        )}
        <button className="human-save-button" type="submit" disabled={disabled || busy}>
          Save Declaration
        </button>
      </form>
      <form className="human-notes-form" onSubmit={saveNotes}>
        <label className="human-field-label" htmlFor="reviewer-notes">Additional Notes for Reviewer</label>
        <textarea
          id="reviewer-notes"
          className="human-field-input"
          rows={3}
          maxLength={4000}
          value={notes}
          disabled={disabled || busy}
          onChange={(event) => setNotes(event.target.value)}
        />
        <button className="human-save-button secondary" type="submit" disabled={disabled || busy || !notes.trim()}>
          Save Reviewer Notes
        </button>
      </form>
      {error && <p className="human-field-error" role="alert">{error}</p>}
    </section>
  );
}