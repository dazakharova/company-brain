import { callBridge } from './bridge.js';

/**
 * @typedef {Object} Customer
 * @property {string} customer_id
 * @property {string} organisation_name
 * @property {string} support_email
 * @property {string} site
 *
 * @typedef {Object} CustomerLaptop
 * @property {string} device_id
 * @property {string} customer_id
 * @property {string} manufacturer
 * @property {string} model
 * @property {string} serial_number
 * @property {string} operating_system
 * @property {string} site
 * @property {'active' | 'in_repair' | 'retired'} status
 *
 * @typedef {Object} CustomersService
 * @property {(options?: {query?: string, signal?: AbortSignal}) => Promise<Customer[]>} list
 * @property {(options: {customerId: string, signal?: AbortSignal}) => Promise<(Customer & {laptops: CustomerLaptop[]}) | null>} get
 */

/** Adapt the isolated desktop bridge to the screen's cancellable service. */
export function createCustomersService(bridge = window.desktop.customers) {
  return {
    list: ({ query = '', signal } = {}) => callBridge(bridge, 'list', query.trim(), signal),
    get: ({ customerId, signal }) => callBridge(bridge, 'get', customerId, signal),
  };
}
