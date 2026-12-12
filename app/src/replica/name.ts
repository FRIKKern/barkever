export async function replicaName(email: string | null, dataset: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${email ?? ''}\n${dataset}`))
  return `barkever-${[...new Uint8Array(hash).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}
