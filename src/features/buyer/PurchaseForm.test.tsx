import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Availability, RaffleSettings } from '../../types';

const { rpc, upload } = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn() }));

vi.mock('../../lib/supabase', () => {
  return {
    PROOF_BUCKET: 'payment-proofs',
    safeErrorMessage: (error: { message?: string }) => error?.message ?? 'Something went wrong.',
    supabase: {
      rpc: (...args: unknown[]) => rpc(...args),
      storage: { from: () => ({ upload: (...args: unknown[]) => upload(...args) }) },
    },
  };
});

const { readReceipt } = vi.hoisted(() => ({ readReceipt: vi.fn() }));
vi.mock('../../lib/ocr', () => ({ readReceipt }));

vi.mock('../../lib/files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/files')>();
  return { ...actual, sniffImageType: vi.fn(async () => 'image/png') };
});

vi.mock('../../lib/sendEmails', () => ({ sendQueuedEmailsNow: vi.fn() }));

import { PurchaseForm } from './PurchaseForm';

const settings = { ticket_price: 20, reservation_hours: 24 } as unknown as RaffleSettings;
const availability = { available: 100, reservation_hours: 24, sales_status: 'OPEN' } as unknown as Availability;

async function fillAndSend(options: { otherApp?: boolean } = {}) {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <PurchaseForm
        settings={settings}
        accounts={[]}
        method="GCASH"
        onMethodChange={() => {}}
        availability={availability}
        onSubmitted={() => {}}
      />
    </MemoryRouter>,
  );
  await user.type(screen.getByLabelText(/email address/i), 'buyer@example.com');
  await user.type(screen.getByLabelText(/full name/i), 'Juan Dela Cruz');
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'receipt.png', { type: 'image/png' });
  await user.upload(screen.getByLabelText(/receipt screenshot/i), file);
  if (!options.otherApp) await screen.findByText(/Ref No\. found|found:/i);
  await user.click(screen.getByLabelText(/this is my receipt/i));
  await user.click(screen.getByLabelText(/i agree to the/i));
  await user.click(screen.getByRole('button', { name: /send order/i }));
}

describe('PurchaseForm repeat purchase', () => {
  beforeEach(() => {
    rpc.mockReset();
    upload.mockReset();
    upload.mockResolvedValue({ error: null });
    readReceipt.mockReset();
    readReceipt.mockResolvedValue({ reference: '1234567890123', amount: 20, text: 'GCash\nRef No. 1234 567 890123' });
    Element.prototype.scrollIntoView = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });

  it('explains a reused receipt next to the Send button and the upload field', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'This receipt (reference number) was already used for another purchase.' },
    });
    await fillAndSend();

    const alert = await screen.findByText(/your order was not sent/i);
    const box = alert.closest('[role="alert"]') as HTMLElement;
    expect(box).toHaveTextContent(/already used for another order/i);
    // The error sits right above the Send button, where a phone user is looking.
    expect(box.nextElementSibling).toBe(screen.getByRole('button', { name: /send order/i }));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // The upload field also says why.
    expect(screen.getAllByText(/each receipt can be used only once/i)).toHaveLength(2);
  });

  it('shows other server errors next to the Send button', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'This email already has 3 purchases waiting for review. Please wait for them to be checked.' },
    });
    await fillAndSend();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /send order/i }).previousElementSibling).toHaveTextContent(
        /3 purchases waiting for review/i,
      ),
    );
  });

  it('rejects a receipt from another app before anything is sent', async () => {
    readReceipt.mockResolvedValue({ reference: '1234567890', amount: 20, text: 'BPI\nInstaPay transfer\nReference No. 1234567890' });
    await fillAndSend({ otherApp: true });

    expect(await screen.findAllByText(/looks like a BPI receipt\. We only accept GCash and Maya/i)).not.toHaveLength(0);
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
