package template

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

type Spec struct {
	APIVersion  string           `yaml:"apiVersion" json:"api_version"`
	Kind        string           `yaml:"kind" json:"kind"`
	Metadata    MetadataSpec     `yaml:"metadata" json:"metadata"`
	Runtime     RuntimeSpec      `yaml:"runtime" json:"runtime"`
	Ports       []PortSpec       `yaml:"ports" json:"ports"`
	Variables   []VariableSpec   `yaml:"variables" json:"variables"`
	ConfigFiles []ConfigFileSpec `yaml:"config_files,omitempty" json:"config_files,omitempty"`
	Install     InstallSpec      `yaml:"install" json:"install"`
}

type MetadataSpec struct {
	Slug         string   `yaml:"slug" json:"slug"`
	Name         string   `yaml:"name" json:"name"`
	GameCategory string   `yaml:"game_category" json:"game_category"`
	Version      string   `yaml:"version" json:"version"`
	Author       string   `yaml:"author" json:"author"`
	Description  string   `yaml:"description" json:"description"`
	Tags         []string `yaml:"tags,omitempty" json:"tags,omitempty"`
}

type RuntimeSpec struct {
	DockerOnly       bool              `yaml:"docker_only,omitempty" json:"docker_only,omitempty"`
	Architecture     string            `yaml:"architecture,omitempty" json:"architecture,omitempty"`
	ManageJava       bool              `yaml:"manage_java,omitempty" json:"manage_java,omitempty"`
	DefaultImage     string            `yaml:"default_image" json:"default_image"`
	ImageRules       []ImageRuleSpec   `yaml:"image_rules,omitempty" json:"image_rules,omitempty"`
	Workdir          string            `yaml:"workdir" json:"workdir"`
	Command          []string          `yaml:"command" json:"command"`
	Stop             StopSpec          `yaml:"stop" json:"stop"`
	StartupDetection StartupDetectSpec `yaml:"startup_detection" json:"startup_detection"`
	BackupHooks      BackupHooksSpec   `yaml:"backup_hooks,omitempty" json:"backup_hooks,omitempty"`
}

type ImageRuleSpec struct {
	MatchVariable string `yaml:"match_variable" json:"match_variable"`
	Pattern       string `yaml:"pattern" json:"pattern"`
	Image         string `yaml:"image" json:"image"`
}

type StopSpec struct {
	Type           string `yaml:"type" json:"type"` // stdin | signal
	Command        string `yaml:"command,omitempty" json:"command,omitempty"`
	TimeoutSeconds int    `yaml:"timeout_seconds" json:"timeout_seconds"`
}

type StartupDetectSpec struct {
	DoneRegex string `yaml:"done_regex" json:"done_regex"`
}

type BackupHooksSpec struct {
	PreCommand  string `yaml:"pre_command,omitempty" json:"pre_command,omitempty"`
	PostCommand string `yaml:"post_command,omitempty" json:"post_command,omitempty"`
}

type PortSpec struct {
	Key                  string `yaml:"key" json:"key"`
	Name                 string `yaml:"name" json:"name"`
	Protocol             string `yaml:"protocol" json:"protocol"` // tcp | udp
	ContainerPort        int    `yaml:"container_port" json:"container_port"`
	Primary              bool   `yaml:"primary" json:"primary"`
	DefaultTunnelEnabled bool   `yaml:"default_tunnel_enabled" json:"default_tunnel_enabled"`
}

type VariableSpec struct {
	Key             string   `yaml:"key" json:"key"`
	Name            string   `yaml:"name" json:"name"`
	Description     string   `yaml:"description" json:"description"`
	Type            string   `yaml:"type" json:"type"` // string | integer | boolean | enum
	Default         string   `yaml:"default" json:"default"`
	Required        bool     `yaml:"required" json:"required"`
	Min             *int     `yaml:"min,omitempty" json:"min,omitempty"`
	Max             *int     `yaml:"max,omitempty" json:"max,omitempty"`
	Options         []string `yaml:"options,omitempty" json:"options,omitempty"`
	ValidationRegex string   `yaml:"validation_regex,omitempty" json:"validation_regex,omitempty"`
	UserViewable    bool     `yaml:"user_viewable" json:"user_viewable"`
	UserEditable    bool     `yaml:"user_editable" json:"user_editable"`
}

type ConfigFileSpec struct {
	Path            string            `yaml:"path" json:"path"`
	Format          string            `yaml:"format" json:"format"` // properties | raw
	CreateIfMissing bool              `yaml:"create_if_missing" json:"create_if_missing"`
	Set             map[string]string `yaml:"set" json:"set"`
}

type InstallSpec struct {
	Image           string   `yaml:"image" json:"image"`
	UseRuntimeImage bool     `yaml:"use_runtime_image,omitempty" json:"use_runtime_image,omitempty"`
	Packages        []string `yaml:"packages,omitempty" json:"packages,omitempty"`
	TimeoutSeconds  int      `yaml:"timeout_seconds" json:"timeout_seconds"`
	Script          string   `yaml:"script" json:"script"`
}

var (
	slugRegex          = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,62}$`)
	varKeyRegex        = regexp.MustCompile(`^[A-Z][A-Z0-9_]{1,48}$`)
	dangerousShellMeta = regexp.MustCompile("[;&|`$<>]")
	placeholderRegex   = regexp.MustCompile(`\{\{([A-Z0-9_]+)\}\}`)
)

// ParseAndValidateYAML parses a GameTemplate YAML document and performs strict schema and security checks.
func ParseAndValidateYAML(raw string) (*Spec, error) {
	var spec Spec
	if err := yaml.Unmarshal([]byte(raw), &spec); err != nil {
		return nil, domain.ErrValidation(fmt.Sprintf("YAML構文エラー: %v", err), nil)
	}
	if spec.APIVersion != "proxpanel.io/v1" || spec.Kind != "GameTemplate" {
		return nil, domain.ErrValidation("apiVersion は proxpanel.io/v1、kind は GameTemplate である必要があります。", nil)
	}
	if !slugRegex.MatchString(spec.Metadata.Slug) {
		return nil, domain.ErrValidation("metadata.slug は小文字英数字とハイフンのみ使用可能です。", nil)
	}
	if strings.TrimSpace(spec.Metadata.Name) == "" || strings.TrimSpace(spec.Metadata.GameCategory) == "" {
		return nil, domain.ErrValidation("metadata.name および metadata.game_category は必須です。", nil)
	}
	if strings.TrimSpace(spec.Runtime.DefaultImage) == "" || len(spec.Runtime.Command) == 0 {
		return nil, domain.ErrValidation("runtime.default_image および runtime.command は必須です。", nil)
	}
	if spec.Runtime.Workdir == "" {
		spec.Runtime.Workdir = "/data"
	}
	if spec.Runtime.Stop.TimeoutSeconds <= 0 {
		spec.Runtime.Stop.TimeoutSeconds = 30
	}
	for _, rule := range spec.Runtime.ImageRules {
		if _, err := regexp.Compile(rule.Pattern); err != nil {
			return nil, domain.ErrValidation(fmt.Sprintf("image_rules の正規表現が不正です: %v", err), nil)
		}
	}
	if spec.Runtime.StartupDetection.DoneRegex != "" {
		if _, err := regexp.Compile(spec.Runtime.StartupDetection.DoneRegex); err != nil {
			return nil, domain.ErrValidation(fmt.Sprintf("startup_detection.done_regex が不正です: %v", err), nil)
		}
	}

	if len(spec.Ports) == 0 {
		return nil, domain.ErrValidation("少なくとも1つのポート定義が必要です。", nil)
	}
	primaryCount := 0
	seenPortKeys := map[string]bool{}
	for _, p := range spec.Ports {
		if p.Key == "" || seenPortKeys[p.Key] {
			return nil, domain.ErrValidation("ports.key は一意である必要があります。", nil)
		}
		seenPortKeys[p.Key] = true
		if p.Protocol != "tcp" && p.Protocol != "udp" {
			return nil, domain.ErrValidation("ports.protocol は tcp または udp のみ指定可能です。", nil)
		}
		if p.ContainerPort < 1024 || p.ContainerPort > 65535 {
			return nil, domain.ErrValidation("ports.container_port は 1024〜65535 の範囲である必要があります。", nil)
		}
		if p.Primary {
			primaryCount++
		}
	}
	if primaryCount != 1 {
		return nil, domain.ErrValidation("primary: true のポートをちょうど1つ指定してください。", nil)
	}

	for _, v := range spec.Variables {
		if !varKeyRegex.MatchString(v.Key) {
			return nil, domain.ErrValidation(fmt.Sprintf("変数キー %q の形式が不正です。", v.Key), nil)
		}
		if v.ValidationRegex != "" {
			if _, err := regexp.Compile(v.ValidationRegex); err != nil {
				return nil, domain.ErrValidation(fmt.Sprintf("変数 %s の validation_regex が不正です: %v", v.Key, err), nil)
			}
		}
	}
	if spec.Install.TimeoutSeconds <= 0 {
		spec.Install.TimeoutSeconds = 600
	}
	if spec.Runtime.Architecture != "" && (!spec.Runtime.DockerOnly ||
		(spec.Runtime.Architecture != "amd64" && spec.Runtime.Architecture != "arm64")) {
		return nil, domain.ErrValidation("runtime.architecture は Docker 用の amd64 または arm64 を指定してください。", nil)
	}
	return &spec, nil
}

// ResolveVariables validates user-supplied environment variables against the template schema and merges defaults.
func ResolveVariables(spec *Spec, current, incoming map[string]string, isAdmin bool) (map[string]string, error) {
	resolved := make(map[string]string, len(spec.Variables))
	for _, v := range spec.Variables {
		val := v.Default
		if current != nil {
			if curVal, ok := current[v.Key]; ok {
				val = curVal
			}
		}
		if incoming != nil {
			if inVal, ok := incoming[v.Key]; ok {
				if !isAdmin && !v.UserEditable && current != nil {
					return nil, domain.ErrForbidden(fmt.Sprintf("変数 %s を変更する権限がありません。", v.Key))
				}
				val = strings.TrimSpace(inVal)
			}
		}

		if v.Required && val == "" {
			return nil, domain.ErrValidation(fmt.Sprintf("必須変数 %s (%s) を入力してください。", v.Name, v.Key), map[string]any{"variable": v.Key})
		}
		if val != "" && dangerousShellMeta.MatchString(val) {
			return nil, domain.ErrValidation(fmt.Sprintf("変数 %s に使用できない特殊文字が含まれています。", v.Key), map[string]any{"variable": v.Key})
		}

		switch v.Type {
		case "integer":
			if val != "" {
				n, err := strconv.Atoi(val)
				if err != nil {
					return nil, domain.ErrValidation(fmt.Sprintf("変数 %s には整数を指定してください。", v.Key), nil)
				}
				if v.Min != nil && n < *v.Min {
					return nil, domain.ErrValidation(fmt.Sprintf("変数 %s は %d 以上である必要があります。", v.Key, *v.Min), nil)
				}
				if v.Max != nil && n > *v.Max {
					return nil, domain.ErrValidation(fmt.Sprintf("変数 %s は %d 以下である必要があります。", v.Key, *v.Max), nil)
				}
			}
		case "boolean":
			if val != "true" && val != "false" {
				return nil, domain.ErrValidation(fmt.Sprintf("変数 %s には true または false を指定してください。", v.Key), nil)
			}
		case "enum":
			matched := false
			for _, opt := range v.Options {
				if val == opt {
					matched = true
					break
				}
			}
			if !matched {
				return nil, domain.ErrValidation(fmt.Sprintf("変数 %s の選択肢が不正です。", v.Key), nil)
			}
		}

		if v.ValidationRegex != "" && val != "" {
			re, err := regexp.Compile(v.ValidationRegex)
			if err != nil || !re.MatchString(val) {
				return nil, domain.ErrValidation(fmt.Sprintf("変数 %s (%s) の形式が正しくありません。", v.Name, v.Key), map[string]any{"variable": v.Key})
			}
		}

		resolved[v.Key] = val
	}
	return resolved, nil
}

// SelectDockerImage returns the matching container image for the resolved template variables.
func SelectDockerImage(spec *Spec, vars map[string]string) string {
	if major := MinecraftJavaMajor(spec, vars); major != 0 {
		return MinecraftJavaImage(major)
	}
	for _, rule := range spec.Runtime.ImageRules {
		val := vars[rule.MatchVariable]
		if re, err := regexp.Compile(rule.Pattern); err == nil && re.MatchString(val) {
			return rule.Image
		}
	}
	return spec.Runtime.DefaultImage
}

// RenderCommand safely expands template variables into clean argv tokens without invoking a shell.
func RenderCommand(spec *Spec, vars map[string]string, memoryMB int) []string {
	heapMB := memoryMB
	if memoryMB > 512 {
		// Reserve ~12% for JVM Metaspace/off-heap inside cgroup memory limit to prevent host OOM killer.
		heapMB = int(float64(memoryMB) * 0.88)
	}
	lookup := func(key string) string {
		if key == "SERVER_MEMORY_MB" {
			return strconv.Itoa(heapMB)
		}
		return vars[key]
	}

	var argv []string
	for _, token := range spec.Runtime.Command {
		trimmed := strings.TrimSpace(token)
		// If a token is purely a single variable like "{{JVM_FLAGS}}", split its space-separated flags into distinct argv elements.
		if !spec.Runtime.DockerOnly && strings.HasPrefix(trimmed, "{{") && strings.HasSuffix(trimmed, "}}") && strings.Count(trimmed, "{{") == 1 {
			key := strings.TrimSuffix(strings.TrimPrefix(trimmed, "{{"), "}}")
			expanded := strings.TrimSpace(lookup(key))
			if expanded == "" {
				continue
			}
			argv = append(argv, strings.Fields(expanded)...)
			continue
		}

		expanded := placeholderRegex.ReplaceAllStringFunc(token, func(m string) string {
			sub := placeholderRegex.FindStringSubmatch(m)
			if len(sub) == 2 {
				return lookup(sub[1])
			}
			return m
		})
		if strings.TrimSpace(expanded) != "" {
			argv = append(argv, expanded)
		}
	}
	return argv
}

// ExpandPlaceholders expands {{VAR}} tokens in config_files values.
func ExpandPlaceholders(text string, vars map[string]string) string {
	return placeholderRegex.ReplaceAllStringFunc(text, func(m string) string {
		sub := placeholderRegex.FindStringSubmatch(m)
		if len(sub) == 2 {
			return vars[sub[1]]
		}
		return m
	})
}
