/**
 * How the server core reaches the pages: text both ways, whatever carries
 * it. On the HTTP server that is a WebSocket per page
 * (`web-socket-connections.ts`); with no server, a page's `MessagePort`
 * (`message-port-connections.ts`).
 */

/** One page's connection. */
export interface Connection {
  /** Whether a message sent now can still reach the page. Sending on a closed connection does nothing. */
  readonly isOpen: boolean;
  send(text: string): void;
  close(): void;
  onMessage(listener: (text: string) => void): void;
  /** Called once, whichever side closed it. */
  onClose(listener: () => void): void;
}

export interface ConnectionSource {
  /**
   * Calls `listener` with every connection made from now on, in the same
   * turn it opens: what the page sends first must find the listeners the
   * core adds to it.
   */
  onConnection(listener: (connection: Connection) => void): void;
}
