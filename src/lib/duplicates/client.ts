/** Ask the server to check records saved from the browser. Fire and forget. */
export function requestDuplicateCheck(kind: 'contact' | 'lead', ids: (string | null | undefined)[]): void {
  const list = ids.filter((x): x is string => !!x)
  if (!list.length) return
  void fetch('/api/duplicates/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, ids: list }),
  }).catch(() => undefined)
}
