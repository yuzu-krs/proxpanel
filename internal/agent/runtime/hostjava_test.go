package runtime

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type hostDownloadTransport func(*http.Request) (*http.Response, error)

func (transport hostDownloadTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return transport(request)
}

func TestHostJavaInstallsPurpur(t *testing.T) {
	for _, build := range []string{"latest", "2568"} {
		t.Run(build, func(t *testing.T) {
			dataDir := t.TempDir()
			runtime := &HostJavaRuntime{
				httpClient: &http.Client{Transport: hostDownloadTransport(func(request *http.Request) (*http.Response, error) {
					want := "https://api.purpurmc.org/v2/purpur/1.21.11/" + build + "/download"
					if request.Method != http.MethodGet || request.URL.String() != want {
						t.Fatalf("unexpected download request %s %s", request.Method, request.URL)
					}
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("test jar"))}, nil
				})},
			}
			err := runtime.RunInstaller(t.Context(), InstallOptions{
				TemplateSlug: "minecraft-java-purpur",
				DataDir:      dataDir,
				EnvVars:      map[string]string{"MC_VERSION": "1.21.11", "PURPUR_BUILD": build},
			}, nil)
			if err != nil {
				t.Fatal(err)
			}
			jar, err := os.ReadFile(filepath.Join(dataDir, "server.jar"))
			if err != nil || string(jar) != "test jar" {
				t.Fatalf("incorrect server.jar contents %q, error %v", jar, err)
			}
		})
	}
}

func TestHostJavaChecksDownloadBeforeReplacingJar(t *testing.T) {
	dest := filepath.Join(t.TempDir(), "server.jar")
	if err := os.WriteFile(dest, []byte("previous jar"), 0o600); err != nil {
		t.Fatal(err)
	}
	host := &HostJavaRuntime{httpClient: &http.Client{Transport: hostDownloadTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("verified jar"))}, nil
	})}}
	const download = "https://example.com/server.jar"
	expected := fmt.Sprintf("%x", sha256.Sum256([]byte("verified jar")))
	if err := host.downloadVerifiedFile(t.Context(), download, dest, strings.Repeat("0", 64), nil); err == nil {
		t.Fatal("download with incorrect checksum was accepted")
	}
	jar, err := os.ReadFile(dest)
	if err != nil || string(jar) != "previous jar" {
		t.Fatalf("failed download changed the previous jar: %q, %v", jar, err)
	}
	if err := host.downloadVerifiedFile(t.Context(), download, dest, expected, nil); err != nil {
		t.Fatal(err)
	}
	jar, err = os.ReadFile(dest)
	if err != nil || string(jar) != "verified jar" {
		t.Fatalf("incorrect verified jar contents: %q, %v", jar, err)
	}
}
