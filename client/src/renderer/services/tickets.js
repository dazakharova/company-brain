import { callBridge } from './bridge.js';

/** Cancellable ticket details; null means the ticket was not found. */
export function createTicketsService(bridge = window.desktop.tickets) {
  return {
    get: ({ ticketId, signal }) => callBridge(bridge, 'get', ticketId, signal),
  };
}
