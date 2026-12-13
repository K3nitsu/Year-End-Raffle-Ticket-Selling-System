import { useState, type FormEvent } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { InlineAlert } from '../../components/UI';
import { supabase } from '../../lib/supabase';

interface Recipient {
  id: string;
  buyer_email: string;
  buyer_full_name: string;
}

export function ComposeEmailPage() {
  const [reference, setReference] = useState('');
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'lookup' | 'send' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function findRecipient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reference.trim()) return;
    setBusy('lookup');
    setRecipient(null);
    setError('');
    setNotice('');
    try {
      const { data, error: lookupError } = await supabase
        .from('purchases')
        .select('id, buyer_email, buyer_full_name')
        .eq('purchase_reference', reference.trim().toUpperCase())
        .maybeSingle();
      if (lookupError) setError('The purchase could not be loaded.');
      else if (!data) setError('No purchase matches that reference.');
      else setRecipient(data);
    } catch {
      setError('The purchase could not be loaded.');
    } finally {
      setBusy(null);
    }
  }

  async function sendEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !recipient || !subject.trim() || !message.trim()) return;
    setBusy('send');
    setError('');
    setNotice('');
    const unknownOutcome = 'Could not confirm whether Brevo accepted this email. Check Brevo before sending again.';
    try {
      const { data, error: sendError } = await supabase.functions.invoke('send-buyer-email', {
        body: { purchaseId: recipient.id, subject, message },
      });
      if (sendError instanceof FunctionsHttpError) {
        const details = await sendError.context.json().catch(() => null);
        setError(details?.checkBeforeRetry ? unknownOutcome : details?.error ?? unknownOutcome);
      } else if (sendError || data?.accepted !== true) {
        setError(unknownOutcome);
      } else {
        setNotice(`Brevo accepted the email to ${recipient.buyer_email}.`);
        setSubject('');
        setMessage('');
      }
    } catch {
      setError(unknownOutcome);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <h1 className="h3 fw-bold mb-1">Compose email</h1>
      <p className="small text-secondary mb-3">Send a message from the raffle’s email address. Replies go to the organizer contact inbox when configured.</p>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
      <section className="card-clean p-3 p-md-4">
        <form onSubmit={findRecipient} className="mb-3">
          <label htmlFor="compose-reference" className="form-label">Purchase reference</label>
          <div className="d-flex flex-wrap gap-2">
            <input
              id="compose-reference"
              className="form-control w-auto"
              value={reference}
              disabled={busy !== null}
              required
              onChange={(event) => {
                setReference(event.target.value);
                setRecipient(null);
                setError('');
                setNotice('');
              }}
            />
            <button type="submit" className="btn btn-outline-secondary" disabled={busy !== null || !reference.trim()}>
              {busy === 'lookup' ? 'Finding buyer…' : 'Find buyer'}
            </button>
          </div>
        </form>
        {recipient && (
          <form onSubmit={sendEmail}>
            <p className="mb-3"><strong>To</strong> {recipient.buyer_full_name} ({recipient.buyer_email})</p>
            <fieldset disabled={busy !== null}>
              <label htmlFor="compose-subject" className="form-label">Subject</label>
              <input
                id="compose-subject"
                className="form-control mb-3"
                value={subject}
                required
                maxLength={150}
                onChange={(event) => setSubject(event.target.value)}
              />
              <label htmlFor="compose-message" className="form-label">Message</label>
              <textarea
                id="compose-message"
                className="form-control mb-3"
                value={message}
                required
                rows={8}
                maxLength={10000}
                onChange={(event) => setMessage(event.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={!subject.trim() || !message.trim()}>
                {busy === 'send' ? 'Sending…' : 'Send email'}
              </button>
            </fieldset>
          </form>
        )}
      </section>
    </>
  );
}
