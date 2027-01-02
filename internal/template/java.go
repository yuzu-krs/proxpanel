package template

import (
	"fmt"
	"strconv"
	"strings"
)

// MinecraftJavaMajor selects Java for a concrete Minecraft or loader version.
// Unresolved legacy settings retain the runtime already configured on the server.
func MinecraftJavaMajor(spec *Spec, vars map[string]string) int {
	if !spec.Runtime.ManageJava {
		return 0
	}
	version := vars["MC_VERSION"]
	if spec.Metadata.Slug == "minecraft-java-mohist" && version == "" {
		version = "1.20.1" // Mohist servers created before the version selector.
	}
	if spec.Metadata.Slug == "minecraft-java-mohist" && version == "1.16.5" {
		return 11
	}
	if spec.Metadata.Slug == "minecraft-java-neoforge" {
		version = strings.SplitN(vars["NEOFORGE_VERSION"], "-", 2)[0]
		if fields := strings.Split(version, "."); len(fields) == 3 {
			major, err := strconv.Atoi(fields[0])
			if err == nil && major < 26 {
				// NeoForge 21.4.x targets Minecraft 1.21.4.
				version = "1." + fields[0] + "." + fields[1]
			}
		}
	}
	fields := strings.Split(version, ".")
	if len(fields) < 2 {
		return 0
	}
	major, err := strconv.Atoi(fields[0])
	if err != nil {
		return 0
	}
	if major >= 26 {
		return 25
	}
	minor, err := strconv.Atoi(fields[1])
	if major != 1 || err != nil {
		return 0
	}
	patch := 0
	if len(fields) >= 3 {
		patch, err = strconv.Atoi(fields[2])
		if err != nil {
			return 0
		}
	}
	if spec.Metadata.Slug == "minecraft-java-paper" {
		switch {
		case minor >= 20:
			return 21
		case minor >= 17:
			return 17
		case minor == 16 && patch == 5:
			return 16
		case minor >= 12:
			return 11
		}
	}
	switch {
	case minor > 20 || minor == 20 && patch >= 5:
		return 21
	case minor >= 18:
		return 17
	case minor == 17:
		return 16
	default:
		return 8
	}
}

func MinecraftJavaImage(major int) string {
	if major == 16 {
		return "eclipse-temurin:16-jdk"
	}
	return fmt.Sprintf("eclipse-temurin:%d-jre-jammy", major)
}
