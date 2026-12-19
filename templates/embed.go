package templates

import "embed"

// OfficialFS embeds the official built-in game templates (Minecraft Java Edition variants).
//
//go:embed official/*.yaml
var OfficialFS embed.FS
