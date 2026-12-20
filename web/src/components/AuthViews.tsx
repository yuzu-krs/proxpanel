import React, { useState } from 'react';
import {
  Alert,
  Anchor,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Paper,
  PasswordInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { AlertCircle } from 'lucide-react';
import { apiFetch } from '../api';
import { User } from '../types';
import { Lang, tr } from '../i18n';

export function SetupWizardView({
  lang,
  onToggleLang,
  mockProxlane,
  onSuccess,
}: {
  lang: Lang;
  onToggleLang: () => void;
  mockProxlane: boolean;
  onSuccess: (user: User) => void;
}) {
  const [email, setEmail] = useState('admin@example.com');
  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [proxlaneToken, setProxlaneToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setLoading(true);
    try {
      const res = await apiFetch<{ user: User }>('/api/v1/setup/initialize', {
        method: 'POST',
        body: JSON.stringify({
          email,
          username,
          display_name: displayName,
          password,
          proxlane_token: proxlaneToken,
        }),
      });
      onSuccess(res.user);
    } catch (ex: any) {
      setErr(ex.message || tr(lang, '初期セットアップに失敗しました', 'Initial setup failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper w="100%" maw={480} p="lg">
        <Group justify="space-between" mb="xs">
          <Group gap="xs">
            <img
              src="/logo.png"
              alt="Proxpanel"
              width={24}
              height={24}
              style={{ display: 'block' }}
            />
            <Text fw={700} size="sm" lts="0.02em">
              {tr(lang, 'Proxpanel // 初期セットアップ', 'Proxpanel // Initial Provisioning')}
            </Text>
          </Group>
          <Button size="compact-xs" variant="default" className="mono-num" onClick={onToggleLang}>
            {lang.toUpperCase()}
          </Button>
        </Group>
        <Text size="xs" c="dimmed" mb="md">
          {tr(
            lang,
            '初期管理者アカウントを作成し、コントロールプレーンを初期化します。',
            'Create the initial administrator account to initialize the control plane.'
          )}
        </Text>

        {err && (
          <Alert color="red" variant="light" icon={<AlertCircle size={15} />} mb="md" py="xs">
            <Text size="xs">{err}</Text>
          </Alert>
        )}

        <form onSubmit={handleSubmit}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
              <TextInput
                label={tr(lang, 'ユーザー名', 'Username')}
                required
                value={username}
                onChange={(e) => setUsername(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <TextInput
                label={tr(lang, '表示名', 'Display Name')}
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.currentTarget.value)}
              />
            </SimpleGrid>

            <TextInput
              label={tr(lang, 'メールアドレス', 'Email Address')}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />

            <PasswordInput
              label={tr(lang, '管理者パスワード (8文字以上)', 'Admin Password (8+ characters)')}
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />

            <Divider
              my={4}
              label={tr(lang, 'Proxlane トンネル連携 (任意)', 'Proxlane Tunnel Integration (Optional)')}
              labelPosition="left"
            />

            <Box>
              <Group justify="space-between" mb={4}>
                <Text size="xs" fw={500}>
                  PROXLANE_AGENT_TOKEN
                </Text>
                {mockProxlane && (
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    onClick={() => setProxlaneToken('pxl_pro_demo_token_2026')}
                  >
                    {tr(lang, '開発用モックトークンをセット', 'Use demo mock token')}
                  </Anchor>
                )}
              </Group>
              <PasswordInput
                placeholder="pxl_..."
                value={proxlaneToken}
                onChange={(e) => setProxlaneToken(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
            </Box>

            <Button type="submit" fullWidth loading={loading} mt="xs">
              {tr(lang, '初期化して管理コンソールを開く', 'Initialize & Open Console')}
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}

export function LoginView({
  lang,
  onToggleLang,
  onSuccess,
}: {
  lang: Lang;
  onToggleLang: () => void;
  onSuccess: (user: User) => void;
}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setLoading(true);
    try {
      const res = await apiFetch<{ user: User }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password, totp_code: totpCode }),
      });
      onSuccess(res.user);
    } catch (ex: any) {
      if (ex.code === 'TOTP_REQUIRED') {
        setNeedsTotp(true);
      }
      setErr(ex.message || tr(lang, '認証に失敗しました', 'Authentication failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper w="100%" maw={380} p="lg">
        <Group justify="space-between" mb={4}>
          <Group gap="xs">
            <img
              src="/logo.png"
              alt="Proxpanel"
              width={24}
              height={24}
              style={{ display: 'block' }}
            />
            <Text fw={700} size="sm" lts="0.02em">
              Proxpanel
            </Text>
          </Group>
          <Button size="compact-xs" variant="default" className="mono-num" onClick={onToggleLang}>
            {lang.toUpperCase()}
          </Button>
        </Group>
        <Text size="xs" c="dimmed" mb="md">
          {tr(lang, 'ゲームサーバー管理コンソールへサインイン', 'Sign in to Game Server Management Console')}
        </Text>

        {err && (
          <Alert
            color={needsTotp && !totpCode ? 'teal' : 'red'}
            variant="light"
            icon={<AlertCircle size={15} />}
            mb="md"
            py="xs"
          >
            <Text size="xs">{err}</Text>
          </Alert>
        )}

        <form onSubmit={handleSubmit}>
          <Stack gap="sm">
            <TextInput
              label={tr(lang, 'ユーザー名 / メールアドレス', 'Username / Email')}
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
            <PasswordInput
              label={tr(lang, 'パスワード', 'Password')}
              required
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            {needsTotp && (
              <TextInput
                label={tr(lang, '二要素認証コード (6桁)', '2FA Verification Code (6 digits)')}
                placeholder="123456"
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.currentTarget.value)}
                styles={{
                  input: { fontFamily: 'var(--mantine-font-family-monospace)', letterSpacing: '0.15em' },
                }}
              />
            )}
            <Button type="submit" fullWidth loading={loading} mt="xs">
              {tr(lang, 'サインイン', 'Sign In')}
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
