package migrations

import "embed"

// SQLiteFS embeds all SQLite schema migrations in lexical order.
//
//go:embed sqlite/*.sql
var SQLiteFS embed.FS
