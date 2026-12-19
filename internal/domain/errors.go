package domain

import (
	"errors"
	"fmt"
)

// AppError represents a structured domain/application error mapped cleanly to HTTP responses.
type AppError struct {
	Code       string         `json:"code"`
	Message    string         `json:"message"`
	HTTPStatus int            `json:"-"`
	Details    map[string]any `json:"details,omitempty"`
	Err        error          `json:"-"`
}

func (e *AppError) Error() string {
	if e.Err != nil {
		return fmt.Sprintf("%s: %s (%v)", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func (e *AppError) Unwrap() error {
	return e.Err
}

func NewError(status int, code, message string, details map[string]any) *AppError {
	return &AppError{
		Code:       code,
		Message:    message,
		HTTPStatus: status,
		Details:    details,
	}
}

func ErrValidation(message string, details map[string]any) *AppError {
	return NewError(422, "VALIDATION_ERROR", message, details)
}

func ErrUnauthorized(message string) *AppError {
	return NewError(401, "UNAUTHORIZED", message, nil)
}

func ErrForbidden(message string) *AppError {
	return NewError(403, "FORBIDDEN", message, nil)
}

func ErrNotFound(resource string) *AppError {
	return NewError(404, "NOT_FOUND", fmt.Sprintf("%s が見つかりません。", resource), map[string]any{"resource": resource})
}

func ErrConflict(code, message string, details map[string]any) *AppError {
	return NewError(409, code, message, details)
}

func ErrSuspended(reason string) *AppError {
	return NewError(423, "SERVER_SUSPENDED", "このサーバーは現在一時停止（サスペンド）されています。", map[string]any{"reason": reason})
}

var ErrNoRows = errors.New("repository: no rows found")
