package domain

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

// NewID generates a time-ordered UUIDv7 string suitable for both SQLite TEXT and PostgreSQL UUID columns.
func NewID() string {
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.NewString()
	}
	return id.String()
}

// ShortID returns a compact 8-character identifier safe for container labels, SFTP usernames, and client names.
func ShortID(id string) string {
	clean := strings.ReplaceAll(id, "-", "")
	if len(clean) <= 8 {
		return clean
	}
	return clean[len(clean)-8:]
}

// NowUTC returns the current UTC timestamp truncated to microseconds for portable DB persistence.
func NowUTC() time.Time {
	return time.Now().UTC().Truncate(time.Microsecond)
}
