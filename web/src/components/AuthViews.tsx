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
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { AlertCircle, ExternalLink } from 'lucide-react';
import { apiFetch } from '../api';
import { User } from '../types';

export function SetupWizardView({
  mockProxlane,
  onSuccess,
}: {
  mockProxlane: boolean;
  onSuccess: (user: User) => void;
}) {
  const [username, setUsername] = useState('admin');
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
          username,
          display_name: username,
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
      <Paper w="100%" maw={460} p="lg">
        <Group gap="xs" mb={4}>
          <img
            src="/logo.png"
            alt="Proxpanel"
            width={26}
            height={26}
            style={{ display: 'block' }}
          />
          <Text fw={700} size="md">
            Proxpanel かんたん初期設定
          </Text>
        </Group>
        <Text size="xs" c="dimmed" mb="md">
          ログイン用のパスワードを決めるだけで、すぐにゲームサーバーを作成できます。
        </Text>

        {err && (
          <Alert color="red" variant="light" icon={<AlertCircle size={15} />} mb="md" py="xs">
            <Text size="xs">{err}</Text>
          </Alert>
        )}

        <form onSubmit={handleSubmit}>
          <Stack gap="sm">
            <TextInput
              label="ログインID（ユーザー名）"
              description="半角英数字（そのまま admin でもOKです）"
              required
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />

            <PasswordInput
              label="パスワード（8文字以上）"
              placeholder="忘れないパスワードを入力"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />

            <Divider my={4} label="ポート開放なしで公開する設定（あとからでもOK）" labelPosition="left" />

            <Box>
              <Group justify="space-between" mb={4}>
                <Text size="xs" fw={600}>
                  Proxlane トークン（任意）
                </Text>
                {mockProxlane ? (
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    onClick={() => setProxlaneToken('pxl_pro_demo_token_2026')}
                  >
                    テスト用トークンを入力
                  </Anchor>
                ) : (
                  <Anchor
                    href="https://proxlane.com/app/tokens#automation"
                    target="_blank"
                    rel="noreferrer"
                    size="xs"
                  >
                    <Group gap={3} wrap="nowrap">
                      <span>Proxlaneでトークンを発行する</span>
                      <ExternalLink size={11} />
                    </Group>
                  </Anchor>
                )}
              </Group>
              <PasswordInput
                placeholder="Proxlane の Automation Token を貼り付け"
                value={proxlaneToken}
                onChange={(e) => setProxlaneToken(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <Text size="xs" c="dimmed" mt={4}>
                ※ 空欄のまま始めて、あとから「Proxlane 公開設定」画面で登録することもできます。
              </Text>
            </Box>

            <Button type="submit" fullWidth loading={loading} mt="xs">
              設定を完了してパネルを開く
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}

export function LoginView({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [identifier, setIdentifier] = useState('admin');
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
      setErr(ex.message || 'ログインに失敗しました');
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
          管理パネルへログイン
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
              label="ログインID（ユーザー名）"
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
                styles={{
                  input: { fontFamily: 'var(--mantine-font-family-monospace)', letterSpacing: '0.15em' },
                }}
              />
            )}
            <Button type="submit" fullWidth loading={loading} mt="xs">
              ログイン
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
