/**
 * A value for a PostgREST filter string (e.g. inside `.or(...)`), wrapped in
 * double quotes so commas, parentheses and dots in it are taken literally —
 * a contact named "כהן, יוסי (בע״מ)" would otherwise break the filter syntax.
 * Backslashes and double quotes inside are escaped, per PostgREST's rules.
 */
export function postgrestQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
