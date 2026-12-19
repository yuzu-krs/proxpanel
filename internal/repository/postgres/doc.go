// Package postgres is reserved for the future PostgreSQL repository adapter.
// All business logic in internal/service consumes internal/repository.Store,
// allowing PostgreSQL support and SQLite->PostgreSQL data migration to be added
// without modifying upper layers.
package postgres
