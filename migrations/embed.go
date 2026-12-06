package migrations

import "embed"

//go:embed *.sql seed/*.sql
var FS embed.FS
