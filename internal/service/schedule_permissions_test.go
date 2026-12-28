package service

import (
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

func TestScheduleRequiresPermissionForEveryTask(t *testing.T) {
	tasks := []domain.ScheduleTask{{ActionType: "power"}, {ActionType: "command"}, {ActionType: "backup"}}
	required := []string{domain.PermPowerManage, domain.PermConsoleWrite, domain.PermBackupsManage}
	if err := checkSchedulePermissions(required, tasks); err != nil {
		t.Fatal(err)
	}
	for i, perm := range required {
		perms := append([]string{domain.PermSettingsManage}, required[:i]...)
		perms = append(perms, required[i+1:]...)
		if checkSchedulePermissions(perms, tasks) == nil {
			t.Errorf("schedule allowed without %s", perm)
		}
	}
}
