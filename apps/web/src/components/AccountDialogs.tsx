import { Alert, Button, Divider, Form, Input, Modal, Spin, Switch, Tabs, Tag, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import { authApi } from '../api/auth';
import { errorMessage } from '../api/client';
import {
  notificationsApi,
  type EmailPreferences,
  type EmailStatus,
  type EmailTestResult,
} from '../api/notifications';
import { usersApi } from '../api/users';
import { USERNAME_MSG, USERNAME_RULE } from '../lib/username';
import { hasPermission, useAuth } from '../store/auth';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

const EMAIL_PREF_ITEMS: Array<{ key: keyof Omit<EmailPreferences, 'enabled'>; label: string }> = [
  { key: 'taskAssigned', label: '任务指派与更新' },
  { key: 'approvalPending', label: '待审批提醒' },
  { key: 'approvalResult', label: '审批结果通知' },
  { key: 'overdueReminder', label: '逾期提醒' },
  { key: 'reportReceived', label: '收到新汇报' },
  { key: 'announcement', label: '实验室公告' },
];

function EmailPreferencesTab() {
  const user = useAuth((s) => s.user);
  const canManageEmail = hasPermission(user, 'user.manage');
  const [prefs, setPrefs] = useState<EmailPreferences | null>(null);
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [savingKey, setSavingKey] = useState<keyof EmailPreferences | null>(null);

  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(canManageEmail);
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<EmailTestResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingPrefs(true);
    notificationsApi
      .getEmailPreferences()
      .then((data) => {
        if (!cancelled) setPrefs(data);
      })
      .catch((error: unknown) => {
        if (!cancelled) message.error(errorMessage(error, '加载邮件偏好失败'));
      })
      .finally(() => {
        if (!cancelled) setLoadingPrefs(false);
      });

    if (canManageEmail) {
      setLoadingStatus(true);
      notificationsApi
        .getEmailStatus()
        .then((status) => {
          if (!cancelled) setEmailStatus(status);
        })
        .catch((error: unknown) => {
          if (!cancelled) message.error(errorMessage(error, '加载 SMTP 状态失败'));
        })
        .finally(() => {
          if (!cancelled) setLoadingStatus(false);
        });
    } else {
      setEmailStatus(null);
      setLoadingStatus(false);
    }

    return () => {
      cancelled = true;
    };
  }, [canManageEmail]);

  async function handleToggle(key: keyof EmailPreferences, checked: boolean) {
    setSavingKey(key);
    try {
      const updated = await notificationsApi.updateEmailPreferences({ [key]: checked });
      setPrefs(updated);
      message.success('邮件偏好已更新');
    } catch (error: unknown) {
      message.error(errorMessage(error));
    } finally {
      setSavingKey(null);
    }
  }

  async function handleSendTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await notificationsApi.testEmail(testTo);
      setTestResult(result);
    } catch (error: unknown) {
      message.error(errorMessage(error));
    } finally {
      setTesting(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {loadingPrefs ? (
        <div style={{ textAlign: 'center', padding: '16px 0' }}>
          <Spin size="small" />
        </div>
      ) : prefs ? (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0' }}>
            <Typography.Text strong style={{ color: 'var(--ink-1)' }}>
              启用邮件通知
            </Typography.Text>
            <Switch
              aria-label="启用邮件通知"
              checked={prefs.enabled}
              loading={savingKey === 'enabled'}
              disabled={savingKey !== null && savingKey !== 'enabled'}
              onChange={(checked) => void handleToggle('enabled', checked)}
            />
          </div>
          {EMAIL_PREF_ITEMS.map((item) => (
            <div
              key={item.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '8px 0 8px 8px',
                borderTop: '1px solid var(--hairline)',
                opacity: prefs.enabled ? 1 : 0.55,
              }}
            >
              <Typography.Text style={{ color: 'var(--ink-1)' }}>{item.label}</Typography.Text>
              <Switch
                aria-label={item.label}
                checked={prefs[item.key]}
                loading={savingKey === item.key}
                disabled={!prefs.enabled || (savingKey !== null && savingKey !== item.key)}
                onChange={(checked) => void handleToggle(item.key, checked)}
              />
            </div>
          ))}
        </div>
      ) : (
        <Typography.Text type="secondary">无法加载邮件通知设置</Typography.Text>
      )}

      {canManageEmail && (
        <>
          <Divider style={{ margin: '12px 0', borderColor: 'var(--hairline)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography.Text strong style={{ color: 'var(--ink-1)' }}>
                SMTP 邮件服务（管理员）
              </Typography.Text>
              {loadingStatus ? (
                <Spin size="small" />
              ) : emailStatus ? (
                <Tag color={emailStatus.configured ? 'green' : 'orange'}>
                  {emailStatus.configured ? '已配置' : '未配置'}
                </Tag>
              ) : null}
            </div>
            {emailStatus &&
              (emailStatus.configured ? (
                <Typography.Text type="secondary" style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                  主机：{emailStatus.host ?? '-'} ｜ 发件人：{emailStatus.from ?? '-'}
                </Typography.Text>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                  当前未配置 SMTP，系统会自动跳过发信并保留站内通知。
                </Typography.Text>
              ))}
            <div style={{ display: 'flex', gap: 8 }}>
              <Input
                aria-label="测试收件邮箱"
                placeholder="测试收件邮箱（留空则发至当前账号邮箱）"
                value={testTo}
                onChange={(event) => setTestTo(event.target.value)}
              />
              <Button loading={testing} onClick={() => void handleSendTest()}>
                发送测试邮件
              </Button>
            </div>
            {testResult && (
              <Alert
                showIcon
                type={testResult.sent ? 'success' : testResult.skipped ? 'warning' : 'error'}
                title={
                  testResult.sent
                    ? '测试邮件已发送'
                    : testResult.skipped
                      ? `已跳过发送：${testResult.reason ?? 'SMTP 未配置'}`
                      : `发送失败：${testResult.reason ?? '未知错误'}`
                }
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}


function RenameForm() {
  const user = useAuth((s) => s.user);
  const changeUsername = useAuth((s) => s.changeUsername);

  return (
    <Form
      layout="vertical"
      onFinish={async (v: { username: string }) => {
        const next = v.username.trim();
        if (next === user?.username) {
          message.error('新用户名不能与当前用户名相同');
          return;
        }
        try {
          await changeUsername(next);
          message.success('用户名已更新');
        } catch (e) {
          message.error(errorMessage(e));
        }
      }}
    >
      <Form.Item
        name="username"
        label="改名"
        rules={[
          { required: true, message: '请输入新用户名' },
          { pattern: USERNAME_RULE, message: USERNAME_MSG },
        ]}
      >
        <Input maxLength={32} placeholder="请输入新用户名" autoComplete="off" />
      </Form.Item>
      <Button type="primary" htmlType="submit" block>
        改名
      </Button>
    </Form>
  );
}

function ProfileDialogContent(props: { onClose: () => void }) {
  const user = useAuth((s) => s.user);
  const loadMe = useAuth((s) => s.loadMe);
  const [activeTab, setActiveTab] = useState<'profile' | 'email'>('profile');

  return (
    <Tabs
      activeKey={activeTab}
      onChange={(key) => setActiveTab(key === 'email' ? 'email' : 'profile')}
      items={[
        {
          key: 'profile',
          label: '基本信息',
          children: (
            <>
            <Form
              layout="vertical"
              initialValues={{
                phone: user?.phone,
                office: user?.office,
                advisor: user?.advisor,
                researchInterest: user?.researchInterest,
              }}
              onFinish={async (v: { phone?: string; office?: string; advisor?: string; researchInterest?: string }) => {
                try {
                  await usersApi.updateMe(v);
                  await loadMe();
                  message.success('已保存');
                  props.onClose();
                } catch (e) {
                  message.error(errorMessage(e));
                }
              }}
            >
              <Form.Item label="邮箱">
                <Input value={user?.email} disabled />
              </Form.Item>
              <Form.Item label="用户名">
                <Input value={user?.username} disabled />
              </Form.Item>
              <Form.Item label="部门">
                <Input value={user?.department?.name ?? '未分配'} disabled />
              </Form.Item>
              <Form.Item name="phone" label="电话">
                <Input maxLength={20} />
              </Form.Item>
              <Form.Item name="office" label="办公室">
                <Input maxLength={50} />
              </Form.Item>
              <Form.Item name="advisor" label="导师">
                <Input maxLength={50} />
              </Form.Item>
              <Form.Item name="researchInterest" label="研究方向">
                <Input maxLength={200} />
              </Form.Item>
              <Button type="primary" htmlType="submit" block>
                保存
              </Button>
            </Form>
            <Divider style={{ margin: '16px 0', borderColor: 'var(--hairline)' }} />
            <RenameForm />
            </>
          ),
        },
        {
          key: 'email',
          label: '邮件通知',
          children: activeTab === 'email' ? <EmailPreferencesTab /> : null,
        },
      ]}
    />
  );
}

export function ProfileDialog(props: { open: boolean; onClose: () => void }) {
  return (
    <Modal title="个人资料" open={props.open} onCancel={props.onClose} footer={null} destroyOnHidden>
      <ProfileDialogContent onClose={props.onClose} />
    </Modal>
  );
}

export function PasswordDialog(props: { open: boolean; onClose: () => void }) {
  const user = useAuth((s) => s.user);
  const login = useAuth((s) => s.login);
  return (
    <Modal title="修改密码" open={props.open} onCancel={props.onClose} footer={null} destroyOnHidden>
      <Form
        layout="vertical"
        onFinish={async (v: { oldPassword: string; newPassword: string }) => {
          try {
            await authApi.changePassword(v.oldPassword, v.newPassword);
            if (user) await login(user.studentNo ?? user.username, v.newPassword);
            message.success('密码已更新');
            props.onClose();
          } catch (e) {
            message.error(errorMessage(e));
          }
        }}
      >
        <Form.Item name="oldPassword" label="原密码" rules={[{ required: true }]}>
          <Input.Password />
        </Form.Item>
        <Form.Item
          name="newPassword"
          label="新密码"
          rules={[{ required: true, pattern: PASSWORD_RULE, message: '至少 8 位，且同时包含字母和数字' }]}
        >
          <Input.Password />
        </Form.Item>
        <Button type="primary" htmlType="submit" block>
          保存
        </Button>
      </Form>
    </Modal>
  );
}
