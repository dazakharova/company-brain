import { callBridge } from './bridge.js';

/**
 * @typedef {Object} Agreement
 * @property {string} agreement_id
 * @property {string} customer_id
 * @property {string} title
 * @property {string} support_plan
 * @property {string} valid_from ISO date (YYYY-MM-DD)
 * @property {string} valid_until ISO date (YYYY-MM-DD)
 * @property {boolean} is_current Valid today (UTC), decided by the API.
 *
 * @typedef {Object} Ticket
 * @property {string} ticket_id
 * @property {string} customer_id
 * @property {string | null} device_id
 * @property {string} opened_at ISO 8601 timestamp in UTC
 * @property {string} title
 * @property {string} description
 * @property {'open' | 'resolved'} status
 * @property {string | null} resolution
 *
 * @typedef {Object} CustomerRecordsService
 * @property {(options: {customerId: string, signal?: AbortSignal}) => Promise<Agreement[] | null>} agreements
 * @property {(options: {customerId: string, signal?: AbortSignal}) => Promise<Ticket[] | null>} tickets
 * @property {(options: {agreementId: string, signal?: AbortSignal}) => Promise<true>} openAgreementPdf
 *   Resolves once the system viewer received the PDF; rejects on any failure.
 */

/** Cancellable access to a customer's agreements and tickets; null means unknown customer. */
export function createCustomerRecordsService(desktop = window.desktop) {
  return {
    agreements: ({ customerId, signal }) => callBridge(desktop.customerAgreements, 'get', customerId, signal),
    tickets: ({ customerId, signal }) => callBridge(desktop.customerTickets, 'get', customerId, signal),
    openAgreementPdf: ({ agreementId, signal }) => callBridge(desktop.agreementPdf, 'open', agreementId, signal),
  };
}
