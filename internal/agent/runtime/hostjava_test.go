package runtime

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type purpurDownloadTransport func(*http.Request) (*http.Response, error)

func (transport purpurDownloadTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return transport(request)
}

func TestHostJavaInstallsPurpur(t *testing.T) {
	for _, build := range []string{"latest", "2568"} {
		t.Run(build, func(t *testing.T) {
			dataDir := t.TempDir()
			runtime := &HostJavaRuntime{
				httpClient: &http.Client{Transport: purpurDownloadTransport(func(request *http.Request) (*http.Response, error) {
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
