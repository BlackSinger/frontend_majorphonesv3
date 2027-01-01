import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AddFunds from './AddFunds';
import { trackEvent } from '../analytics/metaPixel';

jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ currentUser: { uid: 'u1', email: 'u1@example.com' } }) }));
jest.mock('../analytics/metaPixel', () => ({ trackEvent: jest.fn() }));
jest.mock('../firebase/config', () => ({ db: {}, auth: {} }));
jest.mock('firebase/firestore', () => ({ doc: jest.fn(), getDoc: jest.fn() }));
jest.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { getIdToken: jest.fn().mockResolvedValue('id-token-1') } }) }));

const PAYSSION_URL = 'https://createorderpayssion-ezeznlhr5a-uc.a.run.app';
const NOWPAYMENTS_URL = 'https://createordernowpayments-ezeznlhr5a-uc.a.run.app';

const mockOrderResponse = (response: { ok: boolean; status: number; json?: unknown; text?: string }) => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status,
    json: async () => response.json,
    text: async () => response.text ?? '',
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

// The "Select" button that belongs to a payment method row
const selectMethod = (name: string) => {
  let node: HTMLElement | null = screen.getAllByText(name)[0];
  while (node && !within(node).queryByRole('button', { name: /^Select(ed)?$/ })) node = node.parentElement;
  fireEvent.click(within(node!).getByRole('button', { name: /^Select(ed)?$/ }));
};

const payWith = async (name: string, amount: string) => {
  render(<MemoryRouter><AddFunds /></MemoryRouter>);
  selectMethod(name);
  fireEvent.change(screen.getAllByPlaceholderText('0')[0], { target: { value: amount } });
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`Add \\$${amount} via ${name}`) }));
};

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('Cryptomus is not offered as a payment method', () => {
  render(<MemoryRouter><AddFunds /></MemoryRouter>);
  expect(screen.queryByText('Cryptomus')).not.toBeInTheDocument();
  expect(screen.getAllByText('Crypto Payment').length).toBeGreaterThan(0);
});

test('Alipay and KakaoPay are hidden from the payment options', () => {
  render(<MemoryRouter><AddFunds /></MemoryRouter>);
  expect(screen.queryByRole('heading', { name: 'Alipay' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'VietQR' })).toBeInTheDocument();

  selectMethod('South Korea Payment Methods');
  expect(screen.queryByRole('heading', { name: 'KakaoPay' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Credit Card (South Korea)' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'PAYCO' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Samsung Pay (South Korea)' })).toBeInTheDocument();
});

test('Payssion (VietQR): InitiateCheckout uses the Payssion order id', async () => {
  const fetchMock = mockOrderResponse({ ok: true, status: 200, json: { success: true, url: 'https://payssion.com/x', orderId: 'ord-2' } });
  await payWith('VietQR', '5');
  await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('InitiateCheckout', { value: 5, currency: 'USD' }, 'ic_ord-2'));
  expect(fetchMock).toHaveBeenCalledWith(PAYSSION_URL, expect.anything());
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ amount: 5, paymentName: 'vietqr_vn' });
});

test('no InitiateCheckout when the order could not be created', async () => {
  const fetchMock = mockOrderResponse({ ok: false, status: 404, text: 'Payment method not available' });
  await payWith('Crypto Payment', '10');
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(trackEvent).not.toHaveBeenCalled();
});

test('NOWPayments: creates the invoice on its own endpoint, fires InitiateCheckout and redirects', async () => {
  const fetchMock = mockOrderResponse({ ok: true, status: 200, json: { success: true, url: 'https://nowpayments.io/payment/?iid=1', orderId: 'ord-3' } });
  await payWith('Crypto Payment', '10');
  await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('InitiateCheckout', { value: 10, currency: 'USD' }, 'ic_ord-3'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(NOWPAYMENTS_URL, expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ amount: 10 });
});

test('NOWPayments: below the $2 minimum shows the minimum and calls nothing', async () => {
  const fetchMock = mockOrderResponse({ ok: true, status: 200, json: {} });
  await payWith('Crypto Payment', '1');
  expect(await screen.findByText('The minimum amount for Crypto Payment is $2.')).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('NOWPayments: a backend error shows the payment error modal', async () => {
  mockOrderResponse({ ok: false, status: 502, text: '{"success":false,"message":"Payment method not available"}' });
  await payWith('Crypto Payment', '10');
  expect(await screen.findByText('Payment method unavailable')).toBeInTheDocument();
  expect(trackEvent).not.toHaveBeenCalled();
});

const STRIPE_URL = 'https://createorderstripe-ezeznlhr5a-uc.a.run.app';

test('Stripe: creates the checkout on its own endpoint, fires InitiateCheckout and redirects', async () => {
  const fetchMock = mockOrderResponse({ ok: true, status: 200, json: { success: true, url: 'https://checkout.stripe.com/c/pay/cs_1', orderId: 'ord-4' } });
  await payWith('Card Payment', '25');
  await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('InitiateCheckout', { value: 25, currency: 'USD' }, 'ic_ord-4'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(STRIPE_URL, expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ amount: 25 });
});

test('Stripe: the backend range error shows the Stripe limit', async () => {
  mockOrderResponse({ ok: false, status: 400, text: '{"success":false,"message":"Amount must be between $2 and $500"}' });
  await payWith('Card Payment', '600');
  expect(await screen.findByText('Deposit amount must be between $2 and $500')).toBeInTheDocument();
  expect(trackEvent).not.toHaveBeenCalled();
});

test('Stripe: the daily card limit shows when to try again', async () => {
  mockOrderResponse({ ok: false, status: 429, text: '{"success":false,"message":"Too many card recharges","retryAfterHours":7}' });
  await payWith('Card Payment', '10');
  expect(await screen.findByText(/daily limit of card recharges. Please try again in about 7 hours/)).toBeInTheDocument();
  expect(trackEvent).not.toHaveBeenCalled();
});
