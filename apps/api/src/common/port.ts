const DEFAULT_PORT = 3101;

export function readPort(value: string | undefined = process.env.PORT): number {
  const raw = value === undefined || value.trim() === '' ? String(DEFAULT_PORT) : value.trim();
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return port;
}
