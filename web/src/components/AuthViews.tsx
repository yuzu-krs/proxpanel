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

export function SetupWizardView({
  mockProxlane,
  onSuccess,
}: {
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
      setErr(ex.message || '初期セットアップに失敗しました');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper w="100%" maw={480} p="lg">
        <Group gap="xs" mb="xs">
          <img
            src="/logo.png"
            alt="Proxpanel"
            width={24}
            height={24}
            style={{ display: 'block' }}
          />
          <Text fw={700} size="sm" lts="0.02em">
            Proxpanel // Initial Provisioning
          </Text>
        </Group>
        <Text size="xs" c="dimmed" mb="md">
          初期管理者アカウントを作成し、コントロールプレーンを初期化します。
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
                label="ユーザー名"
                required
                value={username}
                onChange={(e) => setUsername(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <TextInput
                label="表示名"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.currentTarget.value)}
              />
            </SimpleGrid>

            <TextInput
              label="メールアドレス"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />

            <PasswordInput
              label="管理者パスワード (8文字以上)"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />

            <Divider my={4} label="Proxlane Tunnel Integration (Optional)" labelPosition="left" />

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
                    開発用モックトークンをセット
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
              初期化して管理コンソールを開く
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}

export function LoginView({ onSuccess }: { onSuccess: (user: User) => void }) {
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
      setErr(ex.message || '認証に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper w="100%" maw={380} p="lg">
        <Group gap="xs" mb={4}>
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
        <Text size="xs" c="dimmed" mb="md">
          ゲームサーバー管理コンソールへサインイン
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
              label="ユーザー名 / メールアドレス"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
            <PasswordInput
              label="パスワード"
              required
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            {needsTotp && (
              <TextInput
                label="二要素認証コード (6桁)"
                placeholder="123456"
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', letterSpacing: '0.15em' } }}
              />
            )}
            <Button type="submit" fullWidth loading={loading} mt="xs">
              サインイン
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
