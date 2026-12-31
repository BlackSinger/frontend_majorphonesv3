import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';

const INVOICE_API = (process.env.NODE_ENV === 'development' && process.env.REACT_APP_INVOICE_API) || 'https://getinvoice-ezeznlhr5a-uc.a.run.app';
const MAX_NAME_LENGTH = 100;

// Balance movements that are not a payment made by the user
const NOT_PAYMENTS = ['Admin Update', 'Inactivity Fee'];

export interface InvoiceTransaction {
  transactionId: string;
  option: string;
  date: string;
  status: string;
  amount: number;
  disputed?: boolean;
}

// Same rule as isInvoiceable in the backend, which has the final word
export const hasInvoice = (record: InvoiceTransaction) =>
  record.status === 'Completed' && Math.round(record.amount * 100) > 0 && !NOT_PAYMENTS.includes(record.option) && !record.disputed;

const getErrorMessage = (status: number, message?: string) => {
  switch (status) {
    case 400:
    case 409:
      return message || 'An error occurred, please try again';
    case 401:
      return 'You are not authenticated or your token is invalid';
    case 403:
      return 'Your account is disabled, please contact our customer support';
    case 404:
      return 'This transaction was not found, please refresh the page';
    case 500:
      return 'Please contact our customer support';
    default:
      return 'An error occurred, please try again';
  }
};

const downloadPdf = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari may still be reading the blob right after the click
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

interface InvoiceModalProps {
  transaction: InvoiceTransaction;
  initialName: string;
  onNameUsed: (name: string) => void;
  onClose: () => void;
}

const InvoiceModal: React.FC<InvoiceModalProps> = ({ transaction, initialName, onNameUsed, onClose }) => {
  const { currentUser } = useAuth();
  const [name, setName] = useState(initialName);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isLoading) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isLoading, onClose]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const billingName = name.trim();
    if (isLoading) return;
    if (!billingName) {
      setError('Please enter the name for the invoice');
      return;
    }
    if (!currentUser) {
      setError(getErrorMessage(401));
      return;
    }

    setError('');
    setIsLoading(true);
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch(INVOICE_API, {
        method: 'POST',
        headers: {
          'Authorization': `${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ orderId: transaction.transactionId, billingName })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(getErrorMessage(response.status, data?.message));
        setIsLoading(false);
        return;
      }
      const blob = await response.blob();
      const fileName = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
      downloadPdf(blob, fileName || `MajorPhones-Invoice-${transaction.transactionId}.pdf`);
      onNameUsed(billingName);
      onClose();
    } catch {
      setError('Network connection error, please check your internet connection');
      setIsLoading(false);
    }
  };

  const details = [
    ['Payment method', transaction.option],
    ['Date', transaction.date],
    ['Recharge amount', `$${transaction.amount.toFixed(2)}`],
  ];

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" style={{ margin: '0' }}>
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="invoice-title"
        className="bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl p-6 w-full max-w-md max-h-full overflow-y-auto border border-slate-700/50 text-left"
      >
        <h3 id="invoice-title" className="text-xl font-bold text-white mb-1">Download Invoice</h3>
        <p className="text-slate-400 text-sm mb-5">Choose who the invoice is made out to and download it as a PDF.</p>

        <label htmlFor="invoice-name" className="block text-sm font-semibold text-emerald-300 uppercase tracking-wider mb-2">
          Invoice to
        </label>
        <input
          id="invoice-name"
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          maxLength={MAX_NAME_LENGTH}
          placeholder="Your name or company"
          autoComplete="off"
          disabled={isLoading}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'invoice-error' : undefined}
          className="w-full px-4 py-3 bg-slate-800/50 border-2 border-slate-600/50 rounded-2xl text-white text-sm placeholder-slate-400 shadow-inner hover:border-slate-500/50 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500/50 transition-all duration-300 disabled:opacity-50"
        />
        {error && <p id="invoice-error" role="alert" className="text-red-400 text-sm mt-2">{error}</p>}

        <dl className="bg-slate-800/50 rounded-xl p-4 mt-5 border border-slate-700/50 space-y-2 text-sm">
          {details.map(([title, value]) => (
            <div key={title} className="flex justify-between gap-4">
              <dt className="text-slate-400">{title}</dt>
              <dd className="text-white font-semibold text-right">{value}</dd>
            </div>
          ))}
          <div>
            <dt className="text-slate-400">Order ID</dt>
            <dd className="font-mono text-blue-400 break-all mt-1">{transaction.transactionId}</dd>
          </div>
        </dl>

        <div className="flex gap-3 mt-6">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="flex-1 bg-slate-700/50 hover:bg-slate-600/50 text-white font-medium py-3 px-4 rounded-xl transition-all duration-300 border border-slate-600/50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isLoading}
            className="flex-1 bg-gradient-to-r from-green-400 to-blue-500 hover:from-green-500 hover:to-blue-600 text-white font-medium py-3 px-4 rounded-xl transition-all duration-300 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? 'Generating...' : 'Download PDF'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default InvoiceModal;
