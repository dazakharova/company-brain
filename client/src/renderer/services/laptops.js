/**
 * @typedef {Object} Laptop
 * @property {string} customer_id
 * @property {string} device_id
 * @property {string} manufacturer
 * @property {string} model
 * @property {string} serial_number
 * @property {string} operating_system
 * @property {string} site
 * @property {"active" | "in_repair" | "retired"} status
 *
 * @typedef {Object} LaptopsService
 * @property {(options?: {query?: string, signal?: AbortSignal}) => Promise<Laptop[]>} list
 */

let nextRequestId = 0;

/** Adapt the isolated desktop bridge to the screen's cancellable service. */
export function createLaptopsService(bridge = window.desktop.laptops) {
  return {
    async list({ query = '', signal } = {}) {
      signal?.throwIfAborted();
      const requestId = ++nextRequestId;
      const cancel = () => bridge.cancel(requestId);
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        const laptops = await bridge.list(query.trim(), requestId);
        signal?.throwIfAborted();
        return laptops;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    },
  };
}
