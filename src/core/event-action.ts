/**
 * Synchronous UI event-action helpers (architecture §5.1).
 *
 * Async work started from a React prop callback must be invoked through one of
 * these helpers so the prop stays a synchronous `() => void` function and every
 * rejection is routed to an explicit failure handler.
 */

export type AsyncAction<Args extends readonly unknown[]> = (...args: Args) => Promise<void>;
export type RejectionHandler = (error: unknown) => void;

/** Run a promise and route any rejection to `onRejected`. Never throws. */
export function fireAndForget(work: Promise<void>, onRejected: RejectionHandler): void {
  work.catch((error: unknown) => {
    onRejected(error);
  });
}

/**
 * Build a synchronous event handler from an async action. The returned
 * function always returns void; a rejected action promise goes to `onRejected`.
 */
export function createAsyncEventHandler<Args extends readonly unknown[]>(
  action: AsyncAction<Args>,
  onRejected: RejectionHandler,
): (...args: Args) => void {
  return (...args: Args): void => {
    fireAndForget(action(...args), onRejected);
  };
}
