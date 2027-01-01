import { useEffect, useState } from 'react';
import { Alert, Button, Paper, Stack, Switch, Text } from '@mantine/core';
import { apiFetch } from '../api';
import { Lang, tr } from '../i18n';

type StartupStatus = { supported: boolean; enabled: boolean };

export function StartupAdminView({
  lang,
  notify,
}: {
  lang: Lang;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [startup, setStartup] = useState<StartupStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [savingPanel, setSavingPanel] = useState(false);

  const loadStartup = async () => {
    setLoadError('');
    try {
      setStartup(await apiFetch<StartupStatus>('/api/v1/admin/startup'));
    } catch (ex: any) {
      setLoadError(ex.message);
    }
  };

  useEffect(() => {
    loadStartup();
  }, []);

  const setPanelStartup = async (enabled: boolean) => {
    setSavingPanel(true);
    try {
      const saved = await apiFetch<StartupStatus>('/api/v1/admin/startup', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
      setStartup(saved);
      notify(tr(lang, 'Proxpanel の起動設定を保存しました', 'Proxpanel startup settings saved'));
    } catch (ex: any) {
      notify(ex.message, true);
    } finally {
      setSavingPanel(false);
    }
  };

  return (
    <Stack gap="md" maw={760}>
      {loadError && (
        <Alert color="red">
          {loadError}
          <Button size="compact-xs" variant="default" ml="xs" onClick={loadStartup}>
            {tr(lang, '再試行', 'Retry')}
          </Button>
        </Alert>
      )}
      {startup?.supported && (
        <Paper p="md">
          <Switch
            label={tr(lang, 'Windows ログイン時に Proxpanel を自動起動', 'Start Proxpanel at Windows sign-in')}
            description={tr(
              lang,
              'このPCにログインするとProxpanelが起動します。ゲームサーバーの自動起動は、各サーバーの「設定」から変更できます。',
              'Proxpanel starts when you sign in to this PC. Configure game server auto-start in each server’s settings.'
            )}
            checked={startup.enabled}
            disabled={savingPanel}
            onChange={(e) => setPanelStartup(e.currentTarget.checked)}
          />
        </Paper>
      )}
      {startup && !startup.supported && (
        <Paper p="md">
          <Text size="sm">{tr(lang, 'この環境では、パネルからログイン時の自動起動を設定できません。', 'Sign-in auto-start is unavailable from the panel in this environment.')}</Text>
        </Paper>
      )}
    </Stack>
  );
}
