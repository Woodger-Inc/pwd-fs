export function serialize(value: unknown, spaces?: number) {
  if (spaces !== undefined && (!Number.isInteger(spaces) || spaces < 0 || spaces > 10)) {
    throw new RangeError('spaces must be an integer between 0 and 10');
  }
  const text = JSON.stringify(value, null, spaces);
  if (text === undefined) throw new TypeError('Expected a JSON-serializable value');
  return text;
}
