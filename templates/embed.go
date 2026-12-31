package templates

import "embed"

// OfficialFS embeds the built-in game templates.
//
//go:embed official/*.yaml
var OfficialFS embed.FS
