import { callBridge } from './bridge.js';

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
 * @property {(options: {deviceId: string, signal?: AbortSignal}) => Promise<Laptop | null>} get
 * @property {(options: {deviceId: string, signal?: AbortSignal}) => Promise<import('./customer-records.js').Ticket[] | null>} tickets
 *   Tickets linked to this laptop, newest first; null means unknown laptop.
 */

/** Adapt the isolated desktop bridge to the screen's cancellable service. */
/** Ticket calls use their own bridge, looked up on first use when none is passed. */
export function createLaptopsService(bridge = window.desktop.laptops, ticketsBridge = undefined) {
  return {
    list: ({ query = '', signal } = {}) => callBridge(bridge, 'list', query.trim(), signal),
    get: ({ deviceId, signal }) => callBridge(bridge, 'get', deviceId, signal),
    tickets: ({ deviceId, signal }) => callBridge(ticketsBridge ?? window.desktop.laptopTickets, 'get', deviceId, signal),
  };
}
