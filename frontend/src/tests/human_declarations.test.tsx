import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { HumanDeclarations } from '../components/HumanDeclarations';

const sessionId = 'session-human-fields';
const humanFields = [
  { field_key: 'declaration_accepted', mandatory: true, human_only: true },
  { field_key: 'submitter_signature', mandatory: true, human_only: true },
  { field_key: 'date_of_submission', mandatory: true, human_only: true },
  { field_key: 'reviewer_notes', mandatory: false, human_only: true },
];

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('human declarations', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps saves busy after one sibling fails and suppresses callbacks after unmount', async () => {
    let finish: (value: Response) => void = () => { throw new Error('Pending save not started'); };
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockRejectedValueOnce(new Error('one save failed'))
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(pending));
    const saved = vi.fn();
    const busy = vi.fn();
    const view = render(<HumanDeclarations sessionId={sessionId} fields={humanFields} onSaved={saved} onBusyChange={busy} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByLabelText(/submitter signature/i), { target: { value: 'Example' } });
    fireEvent.change(screen.getByLabelText(/date of submission/i), { target: { value: '11-11-2026' } });
    const form = screen.getByRole('button', { name: /save declaration/i }).closest('form');
    if (!form) throw new Error('Declaration form missing');
    fireEvent.submit(form);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('button', { name: /save declaration/i })).toBeDisabled();
    expect(busy).toHaveBeenLastCalledWith(true);
    view.unmount();
    await act(async () => {
      finish(response({ field_key: 'submitter_signature', value: 'Example', origin: 'human_entered' }));
    });
    expect(saved).not.toHaveBeenCalled();
  });

  it('keeps AI updates out of human controls and saves explicit human input', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), {
        status: 401,
        headers: { 'x-authentication-required': 'false' },
      }))
      .mockResolvedValueOnce(response({ session_id: sessionId, status: 'in_progress', schema_version: 'active' }, 201))
      .mockResolvedValueOnce(response({
        session_id: sessionId,
        schema_version: 'active',
        sections: [{ section_key: 'section_06', fields: humanFields }],
        status: 'in_progress',
        submitted_at: null,
        readiness: { ready: false, missing_fields: [], invalid_fields: [] },
      }))
      .mockResolvedValueOnce(response({
        request_id: 'request-ai-fields',
        field_updates: humanFields.map((field) => ({
          field_key: field.field_key,
          value: 'AI suggestion',
          origin: 'ai_extracted',
        })),
        clarification: null,
        status: 'in_progress',
      }))
      .mockImplementation(() => Promise.resolve(response({
        field_key: 'human-field',
        value: 'saved',
        origin: 'human_entered',
      })));
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    const declaration = await screen.findByRole('checkbox', { name: /declaration accepted/i });
    const signature = screen.getByRole('textbox', { name: /submitter signature/i });
    expect(screen.getByLabelText(/date of submission/i)).toHaveAttribute('placeholder', 'DD-MM-YYYY');
    const notes = screen.getByRole('textbox', { name: /additional notes for reviewer/i });

    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
      target: { value: 'Please complete my declaration.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => expect(declaration).not.toBeChecked());
    expect(signature).toHaveValue('');
    expect(notes).toHaveValue('');

    fireEvent.click(declaration);
    fireEvent.change(signature, { target: { value: 'Jordan Lee' } });
    fireEvent.change(screen.getByLabelText(/date of submission/i), {
      target: { value: '04-11-2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save declaration/i }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url).includes('/fields/') && init?.method === 'PUT',
    )).toHaveLength(3));
    fireEvent.change(notes, { target: { value: 'Please review this idea.' } });
    fireEvent.click(screen.getByRole('button', { name: /save reviewer notes/i }));

    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) =>
      String(url).includes('/fields/') && init?.method === 'PUT',
    )).toHaveLength(4));
    const savedRequests = fetchMock.mock.calls.filter(([url, init]) =>
      String(url).includes('/fields/') && init?.method === 'PUT',
    );
    expect(savedRequests.map(([url]) => String(url).split('/').pop())).toEqual([
      'declaration_accepted',
      'submitter_signature',
      'date_of_submission',
      'reviewer_notes',
    ]);
    expect(savedRequests.every(([, init]) => JSON.parse(String(init?.body)).value !== 'AI suggestion')).toBe(true);
    expect(JSON.parse(String(savedRequests[2][1]?.body)).value).toBe('2026-11-04');
  });

  it('masks the date of submission to DD-MM-YYYY digits', () => {
    render(<HumanDeclarations sessionId={sessionId} fields={humanFields} onSaved={vi.fn()} />);
    const date = screen.getByLabelText(/date of submission/i);
    fireEvent.change(date, { target: { value: '05a05/1977xyz99' } });
    expect(date).toHaveValue('05-05-1977');
    fireEvent.change(date, { target: { value: 'abc' } });
    expect(date).toHaveValue('');
  });

  it('shows a saved ISO date as DD-MM-YYYY', () => {
    const fields = humanFields.map((field) => field.field_key === 'date_of_submission'
      ? { ...field, value: '1977-05-05', origin: 'human_entered' as const }
      : field);
    render(<HumanDeclarations sessionId={sessionId} fields={fields} onSaved={vi.fn()} />);
    expect(screen.getByLabelText(/date of submission/i)).toHaveValue('05-05-1977');
  });

  it.each(['31-02-2024', '29-02-2023', '00-05-1977', '05-13-1977', '05-05-0977', '05-05-19'])(
    'rejects the invalid date %s without saving',
    (value) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      render(<HumanDeclarations sessionId={sessionId} fields={humanFields} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.change(screen.getByLabelText(/submitter signature/i), { target: { value: 'Example' } });
      const date = screen.getByLabelText(/date of submission/i);
      fireEvent.change(date, { target: { value } });
      fireEvent.blur(date);
      expect(screen.getByRole('alert')).toHaveTextContent('DD-MM-YYYY');
      expect(date).toHaveAttribute('aria-invalid', 'true');
      const form = screen.getByRole('button', { name: /save declaration/i }).closest('form');
      if (!form) throw new Error('Declaration form missing');
      fireEvent.submit(form);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('offers a calendar that fills the typed DD-MM-YYYY value', () => {
    render(<HumanDeclarations sessionId={sessionId} fields={humanFields} onSaved={vi.fn()} />);
    const picker = screen.getByTestId('date-of-submission-picker') as HTMLInputElement;
    const showPicker = vi.fn();
    picker.showPicker = showPicker;
    fireEvent.click(screen.getByRole('button', { name: /open calendar/i }));
    expect(showPicker).toHaveBeenCalledTimes(1);
    fireEvent.change(picker, { target: { value: '1977-05-05' } });
    expect(screen.getByLabelText(/date of submission/i)).toHaveValue('05-05-1977');
    fireEvent.change(screen.getByLabelText(/date of submission/i), { target: { value: '29-02-2024' } });
    expect(picker).toHaveValue('2024-02-29');
  });

  it('accepts a leap day and clears the error once the date is valid', () => {
    render(<HumanDeclarations sessionId={sessionId} fields={humanFields} onSaved={vi.fn()} />);
    const date = screen.getByLabelText(/date of submission/i);
    fireEvent.change(date, { target: { value: '30-02-2024' } });
    fireEvent.blur(date);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.change(date, { target: { value: '29-02-2024' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(date).not.toHaveAttribute('aria-invalid');
  });
});