/** Escape a JS string for safe embedding inside ExtendScript double-quoted literals. */
export function jsString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/[^\x20-\x7e]/g, (ch) => {
      return '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
    });
}

/** Complete double-quoted ExtendScript string literal. */
export function jsStringLiteral(value: string): string {
  return `"${jsString(value)}"`;
}
