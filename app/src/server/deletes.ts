export type Delete = {delete: {id: string; type: string; ifRevisionID?: string; force?: boolean}}
export type Row = {_id: string; _rev: string}

const bare = (id: string) => id.replace(/^drafts\./, '')

export function isDelete(m: unknown): m is Delete {
  const d = (m as Partial<Delete> | null | undefined)?.delete
  return typeof d?.id === 'string' && !!bare(d.id) && !/[\s,]/.test(d.id)
    && typeof d.type === 'string' && d.type.length > 0
    && (d.ifRevisionID === undefined || (typeof d.ifRevisionID === 'string' && d.ifRevisionID.length > 0))
    && (d.force === undefined || typeof d.force === 'boolean')
}

export function exactDeletes({delete: {id, type, ifRevisionID, force}}: Delete, rows: Map<string, Row>): Delete[] {
  const [draft, published] = [rows.get(`drafts.${bare(id)}`), rows.get(bare(id))]
  const seen = draft ?? published
  return [draft, published].flatMap((row) => (row ? [{delete: {id: row._id, type, ifRevisionID: row === seen ? (ifRevisionID ?? row._rev) : row._rev, ...(force && {force})}}] : []))
}
