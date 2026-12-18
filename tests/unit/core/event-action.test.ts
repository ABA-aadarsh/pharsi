import { createAsyncEventHandler, fireAndForget } from '@/core/event-action';

describe('event action helpers', () => {
  it('returns a synchronous handler that forwards arguments', async () => {
    const received: string[] = [];
    const handler = createAsyncEventHandler((value: string) => {
      received.push(value);
      return Promise.resolve();
    }, jest.fn());
    handler('a');
    await Promise.resolve();
    expect(received).toEqual(['a']);
  });

  it('routes asynchronous rejections to the rejection handler', async () => {
    const onRejected = jest.fn();
    const handler = createAsyncEventHandler(async () => {
      await Promise.resolve();
      throw new Error('boom');
    }, onRejected);
    handler();
    await Promise.resolve();
    await Promise.resolve();
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('fireAndForget attaches a rejection handler without throwing', async () => {
    const onRejected = jest.fn();
    fireAndForget(Promise.reject(new Error('nope')), onRejected);
    await Promise.resolve();
    expect(onRejected).toHaveBeenCalledTimes(1);
  });
});
