/**
 * @typedef {Object} Customer
 * @property {string} customer_id
 * @property {string} organisation_name
 * @property {string} support_email
 * @property {string} site
 *
 * @typedef {Object} CustomersService
 * @property {(options?: {query?: string, signal?: AbortSignal}) => Promise<Customer[]>} list
 */

let nextRequestId = 0;

/** Adapt the isolated desktop bridge to the screen's cancellable service. */
export function createCustomersService(bridge = window.desktop.customers) {
  return {
    async list({ query = '', signal } = {}) {
      signal?.throwIfAborted();
      const requestId = ++nextRequestId;
      const cancel = () => bridge.cancel(requestId);
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        const customers = await bridge.list(query.trim(), requestId);
        signal?.throwIfAborted();
        return customers;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    },
  };
}
