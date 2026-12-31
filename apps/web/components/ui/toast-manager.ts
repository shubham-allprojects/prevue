'use client';

export type ToastInput = {
  title?: string;
  description?: string;
  type?: string;
};

type ToastSink = {
  add: (input: ToastInput) => unknown;
};

const pending: ToastInput[] = [];
let sink: ToastSink | null = null;

export const toast = {
  add(input: ToastInput) {
    if (sink) {
      return sink.add(input);
    }
    pending.push(input);
    return undefined;
  },
};

export function bindToastManager(manager: ToastSink) {
  sink = manager;
  while (pending.length > 0) {
    const next = pending.shift();
    if (next) {
      manager.add(next);
    }
  }
}
