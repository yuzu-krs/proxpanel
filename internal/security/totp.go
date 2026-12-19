package security

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"
)

var totpBase32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// GenerateTOTPSecret generates a 160-bit cryptographically random RFC 6238 Base32 secret.
func GenerateTOTPSecret() (string, error) {
	buf := make([]byte, 20)
	if _, err := io.ReadFull(rand.Reader, buf); err != nil {
		return "", err
	}
	return totpBase32.EncodeToString(buf), nil
}

// BuildTOTPAuthURI formats a standard `otpauth://totp/...` URI compatible with Google Authenticator, 1Password, and Authy.
func BuildTOTPAuthURI(issuer, accountName, base32Secret string) string {
	label := url.PathEscape(issuer + ":" + accountName)
	q := url.Values{}
	q.Set("secret", strings.ToUpper(strings.TrimSpace(base32Secret)))
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", "6")
	q.Set("period", "30")
	return fmt.Sprintf("otpauth://totp/%s?%s", label, q.Encode())
}

// GenerateTOTPCodeAt computes the 6-digit RFC 6238 TOTP code for a specific timestamp.
func GenerateTOTPCodeAt(base32Secret string, at time.Time) (string, error) {
	clean := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(base32Secret), " ", ""))
	key, err := totpBase32.DecodeString(clean)
	if err != nil {
		return "", err
	}
	counter := uint64(at.UTC().Unix() / 30)
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], counter)

	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)

	offset := sum[len(sum)-1] & 0x0f
	binCode := (uint32(sum[offset]&0x7f) << 24) |
		(uint32(sum[offset+1]&0xff) << 16) |
		(uint32(sum[offset+2]&0xff) << 8) |
		uint32(sum[offset+3]&0xff)

	otp := binCode % 1_000_000
	return fmt.Sprintf("%06d", otp), nil
}

// VerifyTOTPCode validates a 6-digit TOTP code allowing ±1 30-second window for minor clock skew.
func VerifyTOTPCode(base32Secret, userCode string, now time.Time) bool {
	trimmed := strings.ReplaceAll(strings.TrimSpace(userCode), " ", "")
	if len(trimmed) != 6 {
		return false
	}
	for _, deltaSec := range []int64{0, -30, 30} {
		expected, err := GenerateTOTPCodeAt(base32Secret, now.Add(time.Duration(deltaSec)*time.Second))
		if err != nil {
			return false
		}
		if subtle.ConstantTimeCompare([]byte(trimmed), []byte(expected)) == 1 {
			return true
		}
	}
	return false
}
