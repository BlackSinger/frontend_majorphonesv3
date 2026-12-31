import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import Transactions from './Transactions';

const mockAuth = { currentUser: { uid: 'u1', getIdToken: () => Promise.resolve('id-token-1') } };
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../firebase/config', () => ({ db: {} }));

let mockDocs: Array<{ id: string; [key: string]: unknown }> = [];
jest.mock('firebase/firestore', () => ({
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
  orderBy: () => ({}),
  onSnapshot: (_query: unknown, next: (snapshot: unknown) => void) => {
    next({ forEach: (visit: (doc: unknown) => void) => mockDocs.forEach(({ id, ...data }) => visit({ id, data: () => data })) });
    return () => {};
  },
}));

const API = 'https://getinvoice-ezeznlhr5a-uc.a.run.app';
const recharge = (id: string, data = {}) => ({
  id, amount: 25, status: 'Completed', paymentMethod: 'Stripe', createdAt: { toDate: () => new Date('2026-12-15T12:00:00Z') }, ...data,
});
const fetchMock = jest.fn();
let downloads: string[];

const openInvoice = (id: string) => fireEvent.click(screen.getByRole('button', { name: `Download invoice for ${id}` }));
const typeName = (value: string) => fireEvent.change(screen.getByLabelText('Invoice to'), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

beforeEach(() => {
  mockDocs = [recharge('order-1'), recharge('order-2')];
  downloads = [];
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => 'attachment; filename="MajorPhones-INV-1.pdf"' },
    blob: async () => new Blob(['%PDF-']),
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  URL.createObjectURL = jest.fn(() => 'blob:invoice');
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

test('only settled payments offer an invoice', () => {
  mockDocs = [
    recharge('ok'),
    recharge('created', { status: 'Created' }),
    recharge('negative', { amount: -5 }),
    recharge('zero', { amount: 0 }),
    recharge('admin', { paymentMethod: 'Admin Update' }),
    recharge('fee', { paymentMethod: 'Inactivity Fee' }),
    recharge('disputed', { disputeId: 'dp_1' }),
  ];
  render(<Transactions />);
  const buttons = screen.getAllByRole('button', { name: /Download invoice for/ });
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['Download invoice for ok']);
});

test('downloads the PDF with the chosen name and keeps it for the next invoice', async () => {
  render(<Transactions />);
  openInvoice('order-1');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('$25.00')).toBeInTheDocument();
  expect(within(dialog).getByText('order-1')).toBeInTheDocument();
  typeName('  Acme Inc.  ');
  submit();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(downloads).toEqual(['MajorPhones-INV-1.pdf']);
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe(API);
  expect(options.headers.Authorization).toBe('id-token-1');
  expect(JSON.parse(options.body)).toEqual({ orderId: 'order-1', billingName: 'Acme Inc.' });

  openInvoice('order-2');
  expect(screen.getByLabelText('Invoice to')).toHaveValue('Acme Inc.');
});

test('asks for a name before calling the server', () => {
  render(<Transactions />);
  openInvoice('order-1');
  typeName('   ');
  submit();
  expect(screen.getByRole('alert')).toHaveTextContent('Please enter the name');
  expect(fetchMock).not.toHaveBeenCalled();
});

test('shows server and network errors and allows a retry', async () => {
  render(<Transactions />);
  openInvoice('order-1');
  typeName('株式会社');
  fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ message: 'The billing name has characters we cannot print' }) });
  submit();
  expect(await screen.findByText('The billing name has characters we cannot print')).toBeInTheDocument();
  typeName('Acme');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  submit();
  expect(await screen.findByText(/Network connection error/)).toBeInTheDocument();
  submit();
  await waitFor(() => expect(downloads).toHaveLength(1));
});

test('closes with Cancel and Escape', () => {
  render(<Transactions />);
  openInvoice('order-1');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  openInvoice('order-1');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
