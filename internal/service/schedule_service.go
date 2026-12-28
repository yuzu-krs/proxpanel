package service

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// NextCronTime parses a standard 5-field cron expression (`min hour dom month dow` or `@hourly`/`@daily`/`@weekly`)
// and returns the next execution timestamp strictly after `from` (in UTC).
func NextCronTime(expr string, from time.Time) (time.Time, error) {
	trimmed := strings.TrimSpace(strings.ToLower(expr))
	switch trimmed {
	case "@hourly":
		trimmed = "0 * * * *"
	case "@daily", "@midnight":
		trimmed = "0 0 * * *"
	case "@weekly":
		trimmed = "0 0 * * 0"
	}

	fields := strings.Fields(trimmed)
	if len(fields) != 5 {
		return time.Time{}, domain.ErrValidation("Cron式は5フィールド（例: `0 4 * * *` または `*/30 * * * *`）で指定してください。", nil)
	}

	mins, err := parseCronField(fields[0], 0, 59)
	if err != nil {
		return time.Time{}, err
	}
	hours, err := parseCronField(fields[1], 0, 23)
	if err != nil {
		return time.Time{}, err
	}
	doms, err := parseCronField(fields[2], 1, 31)
	if err != nil {
		return time.Time{}, err
	}
	months, err := parseCronField(fields[3], 1, 12)
	if err != nil {
		return time.Time{}, err
	}
	dows, err := parseCronField(fields[4], 0, 7)
	if err != nil {
		return time.Time{}, err
	}
	if dows[7] {
		dows[0] = true
	}

	cur := from.UTC().Truncate(time.Minute).Add(time.Minute)
	limit := cur.Add(366 * 24 * time.Hour)
	for cur.Before(limit) {
		if !months[int(cur.Month())] {
			cur = time.Date(cur.Year(), cur.Month()+1, 1, 0, 0, 0, 0, time.UTC)
			continue
		}
		if !doms[cur.Day()] || !dows[int(cur.Weekday())] {
			cur = time.Date(cur.Year(), cur.Month(), cur.Day()+1, 0, 0, 0, 0, time.UTC)
			continue
		}
		if !hours[cur.Hour()] {
			cur = time.Date(cur.Year(), cur.Month(), cur.Day(), cur.Hour()+1, 0, 0, 0, time.UTC)
			continue
		}
		if !mins[cur.Minute()] {
			cur = cur.Add(time.Minute)
			continue
		}
		return cur, nil
	}
	return time.Time{}, domain.ErrValidation("指定されたCron式の次回実行時刻を算出できませんでした。", nil)
}

func parseCronField(field string, minVal, maxVal int) (map[int]bool, error) {
	allowed := make(map[int]bool, maxVal-minVal+1)
	for _, part := range strings.Split(field, ",") {
		part = strings.TrimSpace(part)
		step := 1
		if slash := strings.IndexByte(part, '/'); slash >= 0 {
			s, err := strconv.Atoi(part[slash+1:])
			if err != nil || s <= 0 {
				return nil, domain.ErrValidation(fmt.Sprintf("不正なCronステップ値です: %s", field), nil)
			}
			step = s
			part = part[:slash]
		}

		var start, end int
		switch {
		case part == "*":
			start, end = minVal, maxVal
		case strings.Contains(part, "-"):
			bounds := strings.SplitN(part, "-", 2)
			a, err1 := strconv.Atoi(bounds[0])
			b, err2 := strconv.Atoi(bounds[1])
			if err1 != nil || err2 != nil || a < minVal || b > maxVal || a > b {
				return nil, domain.ErrValidation(fmt.Sprintf("不正なCron範囲指定です: %s", field), nil)
			}
			start, end = a, b
		default:
			v, err := strconv.Atoi(part)
			if err != nil || v < minVal || v > maxVal {
				return nil, domain.ErrValidation(fmt.Sprintf("不正なCron値です: %s", field), nil)
			}
			start, end = v, v
		}
		for v := start; v <= end; v += step {
			allowed[v] = true
		}
	}
	if len(allowed) == 0 {
		return nil, domain.ErrValidation(fmt.Sprintf("空のCronフィールドです: %s", field), nil)
	}
	return allowed, nil
}

type UpsertScheduleTaskInput struct {
	ActionType   string         `json:"action_type"` // command | power | backup
	Payload      map[string]any `json:"payload"`
	DelaySeconds int            `json:"delay_seconds"`
}

type UpsertScheduleInput struct {
	Name           string                    `json:"name"`
	CronExpr       string                    `json:"cron_expr"`
	OnlyWhenOnline bool                      `json:"only_when_online"`
	IsActive       bool                      `json:"is_active"`
	Tasks          []UpsertScheduleTaskInput `json:"tasks"`
}

func checkSchedulePermissions(perms []string, tasks []domain.ScheduleTask) error {
	for _, task := range tasks {
		var required string
		switch task.ActionType {
		case "command":
			required = domain.PermConsoleWrite
		case "power":
			required = domain.PermPowerManage
		case "backup":
			required = domain.PermBackupsManage
		default:
			return domain.ErrValidation("不正なタスクです。", nil)
		}
		if !slices.Contains(perms, required) {
			return domain.ErrForbidden("タスクの実行に必要な権限がありません: " + required)
		}
	}
	return nil
}

func validateScheduleTasks(in []UpsertScheduleTaskInput) ([]domain.ScheduleTask, error) {
	if len(in) == 0 {
		return nil, domain.ErrValidation("少なくとも1つ以上の実行タスクを追加してください。", nil)
	}
	if len(in) > 16 {
		return nil, domain.ErrValidation("1スケジュールあたりのタスク数は最大16件です。", nil)
	}
	out := make([]domain.ScheduleTask, 0, len(in))
	for idx, t := range in {
		act := strings.ToLower(strings.TrimSpace(t.ActionType))
		if act != "command" && act != "power" && act != "backup" {
			return nil, domain.ErrValidation("action_type は command, power, または backup を指定してください。", nil)
		}
		delay := t.DelaySeconds
		if delay < 0 {
			delay = 0
		}
		if delay > 600 {
			delay = 600
		}
		payload := t.Payload
		if payload == nil {
			payload = map[string]any{}
		}
		out = append(out, domain.ScheduleTask{
			SequenceOrder: idx + 1,
			ActionType:    act,
			Payload:       payload,
			DelaySeconds:  delay,
		})
	}
	return out, nil
}

func (c *Container) CreateSchedule(ctx context.Context, serverID string, in UpsertScheduleInput, perms []string) (*domain.Schedule, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, domain.ErrValidation("スケジュール名を入力してください。", nil)
	}
	now := domain.NowUTC()
	nextRun, err := NextCronTime(in.CronExpr, now)
	if err != nil {
		return nil, err
	}
	tasks, err := validateScheduleTasks(in.Tasks)
	if err != nil {
		return nil, err
	}
	if err := checkSchedulePermissions(perms, tasks); err != nil {
		return nil, err
	}

	var nextPtr *time.Time
	if in.IsActive {
		nextPtr = &nextRun
	}
	sc := &domain.Schedule{
		ID:             domain.NewID(),
		ServerID:       serverID,
		Name:           name,
		CronExpr:       strings.TrimSpace(in.CronExpr),
		OnlyWhenOnline: in.OnlyWhenOnline,
		IsActive:       in.IsActive,
		NextRunAt:      nextPtr,
		CreatedAt:      now,
	}
	if err := c.Store.Schedules().Create(ctx, sc, tasks); err != nil {
		return nil, err
	}
	return c.Store.Schedules().GetByID(ctx, sc.ID)
}

func (c *Container) UpdateSchedule(ctx context.Context, serverID, scheduleID string, in UpsertScheduleInput, perms []string) (*domain.Schedule, error) {
	cur, err := c.Store.Schedules().GetByID(ctx, scheduleID)
	if err != nil || cur.ServerID != serverID {
		return nil, domain.ErrNotFound("スケジュール")
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, domain.ErrValidation("スケジュール名を入力してください。", nil)
	}
	now := domain.NowUTC()
	nextRun, err := NextCronTime(in.CronExpr, now)
	if err != nil {
		return nil, err
	}
	tasks, err := validateScheduleTasks(in.Tasks)
	if err != nil {
		return nil, err
	}
	if err := checkSchedulePermissions(perms, tasks); err != nil {
		return nil, err
	}

	cur.Name = name
	cur.CronExpr = strings.TrimSpace(in.CronExpr)
	cur.OnlyWhenOnline = in.OnlyWhenOnline
	cur.IsActive = in.IsActive
	if in.IsActive {
		cur.NextRunAt = &nextRun
	} else {
		cur.NextRunAt = nil
	}
	if err := c.Store.Schedules().Update(ctx, cur, tasks); err != nil {
		return nil, err
	}
	return c.Store.Schedules().GetByID(ctx, cur.ID)
}

func (c *Container) DeleteSchedule(ctx context.Context, serverID, scheduleID string) error {
	cur, err := c.Store.Schedules().GetByID(ctx, scheduleID)
	if err != nil || cur.ServerID != serverID {
		return domain.ErrNotFound("スケジュール")
	}
	return c.Store.Schedules().Delete(ctx, scheduleID)
}

// Only the background worker runs without a user's permissions.
func (c *Container) RunSchedule(ctx context.Context, serverID, scheduleID string, perms []string) error {
	return c.executeSchedule(ctx, serverID, scheduleID, true, perms)
}

func (c *Container) executeSchedule(ctx context.Context, serverID, scheduleID string, manual bool, perms []string) error {
	sc, err := c.Store.Schedules().GetByID(ctx, scheduleID)
	if err != nil || sc.ServerID != serverID {
		return domain.ErrNotFound("スケジュール")
	}
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return domain.ErrNotFound("サーバー")
	}
	if srv.IsSuspended {
		return domain.ErrSuspended(srv.SuspendReason)
	}
	if manual {
		if err := checkSchedulePermissions(perms, sc.Tasks); err != nil {
			return err
		}
	}
	if !manual && sc.OnlyWhenOnline && srv.Status != domain.ServerStatusRunning {
		return nil
	}

	now := domain.NowUTC()
	var nextPtr *time.Time
	if sc.IsActive {
		if nx, nxErr := NextCronTime(sc.CronExpr, now); nxErr == nil {
			nextPtr = &nx
		}
	}
	_ = c.Store.Schedules().UpdateRunTimestamps(ctx, sc.ID, now, nextPtr)

	go c.runScheduleTasksAsync(srv.ID, srv.NodeID, sc.Name, sc.Tasks)
	return nil
}

func (c *Container) runScheduleTasksAsync(serverID, nodeID, scheduleName string, tasks []domain.ScheduleTask) {
	for _, t := range tasks {
		if t.DelaySeconds > 0 {
			time.Sleep(time.Duration(t.DelaySeconds) * time.Second)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		switch t.ActionType {
		case "command":
			if cmdStr, ok := t.Payload["command"].(string); ok && strings.TrimSpace(cmdStr) != "" {
				_ = c.Gateway.SendCommand(ctx, nodeID, serverID, strings.TrimSpace(cmdStr))
			}
		case "power":
			if act, ok := t.Payload["action"].(string); ok && strings.TrimSpace(act) != "" {
				_ = c.PowerServer(ctx, serverID, strings.TrimSpace(act))
			}
		case "backup":
			bkName := fmt.Sprintf("Scheduled (%s)", scheduleName)
			if custom, ok := t.Payload["name"].(string); ok && strings.TrimSpace(custom) != "" {
				bkName = strings.TrimSpace(custom)
			}
			_, _ = c.CreateBackup(ctx, serverID, bkName)
		}
		cancel()
	}
}

// StartBackgroundWorkers launches the Cron schedule ticker and periodic Proxlane quota/bandwidth sync loop.
func (c *Container) StartBackgroundWorkers(ctx context.Context) {
	go func() {
		cronTicker := time.NewTicker(15 * time.Second)
		syncTicker := time.NewTicker(5 * time.Minute)
		defer cronTicker.Stop()
		defer syncTicker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-cronTicker.C:
				now := domain.NowUTC()
				due, err := c.Store.Schedules().ListDue(ctx, now)
				if err != nil {
					continue
				}
				for _, sc := range due {
					_ = c.executeSchedule(ctx, sc.ServerID, sc.ID, false, nil)
				}
			case <-syncTicker.C:
				cfg, err := c.Store.Proxlane().GetConfig(ctx)
				if err == nil && cfg.AgentTokenEnc != "" {
					prevPct := int64(0)
					if cfg.BandwidthLimitBytes > 0 {
						prevPct = (cfg.BandwidthUsedBytes * 100) / cfg.BandwidthLimitBytes
					}
					if ov, syncErr := c.SyncProxlaneOverview(ctx); syncErr == nil && ov.BandwidthLimitBytes > 0 {
						newPct := (ov.BandwidthUsedBytes * 100) / ov.BandwidthLimitBytes
						if prevPct < 80 && newPct >= 80 {
							c.SendDiscordNotification(ctx, "proxlane.alert", "Proxlane 月間転送量 80% 到達警告",
								fmt.Sprintf("Proxlane (%s) の月間転送量が %d%% に達しました。", strings.ToUpper(ov.PlanName), newPct), 0xeab308)
						}
					}
				}
			}
		}
	}()
}
