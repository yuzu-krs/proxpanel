import { type FormEvent, useState } from 'react';
import { Button, Chip, Group, NumberInput, Paper, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { Plus } from 'lucide-react';
import { apiFetch } from '../api';
import { Lang, tr } from '../i18n';
import { scheduleCron, scheduleWeekdays, scheduleZoneLabel, ScheduleFrequency, ScheduleZone } from '../scheduleTiming';
import { ScheduleTask } from '../types';

type ScheduleAction = 'backup' | 'restart' | 'stop' | 'start' | 'command';

export function ScheduleForm({
  lang,
  serverId,
  javaServer,
  zone,
  onZoneChange,
  onSaved,
  notify,
}: {
  lang: Lang;
  serverId: string;
  javaServer: boolean;
  zone: ScheduleZone;
  onZoneChange: (zone: ScheduleZone) => void;
  onSaved: () => void;
  notify: (message: string, isError?: boolean) => void;
}) {
  const [frequency, setFrequency] = useState<ScheduleFrequency>('daily');
  const [clockTime, setClockTime] = useState('04:00');
  const [hourlyMinute, setHourlyMinute] = useState<number | string>(0);
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [customCron, setCustomCron] = useState('');
  const [action, setAction] = useState<ScheduleAction>('backup');
  const [name, setName] = useState('');
  const [argument, setArgument] = useState('');
  const [onlyWhenOnline, setOnlyWhenOnline] = useState(false);
  const [saving, setSaving] = useState(false);

  const actions: Record<ScheduleAction, string> = {
    backup: tr(lang, 'バックアップを作成', 'Create backup'),
    restart: tr(lang, 'サーバーを再起動', 'Restart server'),
    stop: tr(lang, 'サーバーを停止', 'Stop server'),
    start: tr(lang, 'サーバーを起動', 'Start server'),
    command: tr(lang, 'コマンドを実行', 'Run command'),
  };
  const cron = scheduleCron(frequency, clockTime, weekdays, zone, customCron, hourlyMinute);

  const applyPreset = (preset: 'backup' | 'save' | 'restart') => {
    setFrequency(preset === 'save' ? 'hourly' : 'daily');
    setClockTime(preset === 'restart' ? '05:00' : '04:00');
    if (preset === 'save') setHourlyMinute(0);
    setAction(preset === 'save' ? 'command' : preset);
    setArgument(preset === 'save' ? 'save-all' : '');
    setOnlyWhenOnline(preset !== 'backup');
    setName(
      preset === 'backup' ? tr(lang, '毎日バックアップ', 'Daily backup')
        : preset === 'restart' ? tr(lang, '毎日再起動', 'Daily restart')
          : tr(lang, '毎時ワールド保存', 'Hourly world save')
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cron || saving || (action === 'command' && !argument.trim())) return;

    const task: ScheduleTask = { action_type: 'power', payload: { action }, delay_seconds: 0 };
    if (action === 'backup') {
      task.action_type = 'backup';
      task.payload = { name: argument.trim() };
    } else if (action === 'command') {
      task.action_type = 'command';
      task.payload = { command: argument.trim() };
    }

    setSaving(true);
    try {
      await apiFetch(`/api/v1/servers/${serverId}/schedules`, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || actions[action],
          cron_expr: cron,
          only_when_online: action !== 'start' && onlyWhenOnline,
          is_active: true,
          tasks: [task],
        }),
      });
      onSaved();
      notify(tr(lang, 'スケジュールを登録しました', 'Schedule created'));
    } catch (error) {
      notify(error instanceof Error ? error.message : tr(lang, 'スケジュールを登録できませんでした', 'Could not create the schedule'), true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper p="md">
      <Group justify="space-between" mb="sm">
        <Text fw={600} size="sm">{tr(lang, 'スケジュールを追加', 'Add a schedule')}</Text>
        <Group gap={6}>
          <Button size="compact-xs" variant="default" onClick={() => applyPreset('backup')}>
            {tr(lang, '毎日バックアップ', 'Daily backup')}
          </Button>
          {javaServer && (
            <Button size="compact-xs" variant="default" onClick={() => applyPreset('save')}>
              {tr(lang, '毎時ワールド保存', 'Hourly world save')}
            </Button>
          )}
          <Button size="compact-xs" variant="default" onClick={() => applyPreset('restart')}>
            {tr(lang, '毎日再起動', 'Daily restart')}
          </Button>
        </Group>
      </Group>

      <form onSubmit={submit}>
        <Stack gap="sm">
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <Select
              label={tr(lang, '実行すること', 'Action')}
              value={action}
              allowDeselect={false}
              data={Object.entries(actions).map(([value, label]) => ({ value, label }))}
              onChange={(value) => {
                if (!value) return;
                const next = value as ScheduleAction;
                setAction(next);
                setArgument('');
                setOnlyWhenOnline(next === 'restart' || next === 'stop' || next === 'command');
              }}
            />
            <Select
              label={tr(lang, '繰り返し', 'Repeat')}
              value={frequency}
              allowDeselect={false}
              data={[
                { value: 'daily', label: tr(lang, '毎日', 'Daily') },
                { value: 'weekly', label: tr(lang, '曜日を選ぶ', 'Selected weekdays') },
                { value: 'hourly', label: tr(lang, '1時間ごと', 'Every hour') },
                { value: 'custom', label: tr(lang, '詳細設定（Cron）', 'Advanced (Cron)') },
              ]}
              onChange={(value) => {
                if (!value) return;
                if (value === 'custom' && !customCron) setCustomCron(cron);
                setFrequency(value as ScheduleFrequency);
              }}
            />
            {frequency !== 'custom' && (
              <Select
                label={tr(lang, '時間帯', 'Time zone')}
                value={zone}
                allowDeselect={false}
                data={[
                  { value: 'Asia/Tokyo', label: scheduleZoneLabel('Asia/Tokyo', lang) },
                  { value: 'UTC', label: scheduleZoneLabel('UTC', lang) },
                ]}
                onChange={(value) => value && onZoneChange(value as ScheduleZone)}
              />
            )}
          </SimpleGrid>

          {frequency === 'weekly' && (
            <Stack gap={6} role="group" aria-label={tr(lang, '実行する曜日', 'Weekdays')}>
              <Text size="sm" fw={500}>{tr(lang, '実行する曜日', 'Weekdays')}</Text>
              <Chip.Group multiple value={weekdays} onChange={setWeekdays}>
                <Group gap={6}>
                  {scheduleWeekdays(lang).map((day) => (
                    <Chip key={day.value} value={day.value} size="xs" variant="outline">
                      {day.label}
                    </Chip>
                  ))}
                </Group>
              </Chip.Group>
            </Stack>
          )}

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            {(frequency === 'daily' || frequency === 'weekly') && (
              <TextInput
                type="time"
                required
                label={tr(lang, '実行時刻', 'Time')}
                value={clockTime}
                onChange={(event) => setClockTime(event.currentTarget.value)}
              />
            )}
            {frequency === 'hourly' && (
              <NumberInput
                required
                label={tr(lang, '実行する分（0〜59）', 'Minute of each hour (0–59)')}
                value={hourlyMinute}
                onChange={setHourlyMinute}
                min={0}
                max={59}
                allowDecimal={false}
                allowNegative={false}
                clampBehavior="strict"
              />
            )}
            {frequency === 'custom' && (
              <TextInput
                label={tr(lang, 'Cron 式（UTC）', 'Cron expression (UTC)')}
                required
                placeholder="0 4 * * *"
                value={customCron}
                onChange={(event) => setCustomCron(event.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
            )}
            <TextInput
              label={tr(lang, 'スケジュール名（任意）', 'Schedule name (optional)')}
              placeholder={actions[action]}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            {(action === 'backup' || action === 'command') && (
              <TextInput
                label={action === 'command' ? tr(lang, '実行コマンド', 'Command') : tr(lang, 'バックアップ名（任意）', 'Backup name (optional)')}
                required={action === 'command'}
                value={argument}
                onChange={(event) => setArgument(event.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
            )}
          </SimpleGrid>

          <Group justify="space-between">
            <Switch
              size="xs"
              disabled={action === 'start'}
              label={tr(lang, 'サーバーが稼働中のときだけ実行', 'Run only while the server is running')}
              checked={action !== 'start' && onlyWhenOnline}
              onChange={(event) => setOnlyWhenOnline(event.currentTarget.checked)}
            />
            <Button type="submit" loading={saving} disabled={!cron || (action === 'command' && !argument.trim())} leftSection={<Plus size={13} />}>
              {tr(lang, 'スケジュール追加', 'Add Schedule')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}
