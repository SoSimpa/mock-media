import { introspectSchema } from '@/lib/schema-introspect'
import { SchemaExplorer } from '@/components/schema-explorer'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Schema explorer — Mock Media',
  description: 'Browse live SQLite tables, columns, indexes, and foreign keys from sqlite_master and PRAGMA.',
}

export default function SchemaPage() {
  const snapshot = introspectSchema()
  return <SchemaExplorer snapshot={snapshot} />
}
