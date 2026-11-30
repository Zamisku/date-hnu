import { Button, Form, Input, Modal, message } from 'antd';
import { authApi } from '../api/auth';
import { errorMessage } from '../api/client';
import { usersApi } from '../api/users';
import { useAuth } from '../store/auth';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

export function ProfileDialog(props: { open: boolean; onClose: () => void }) {
  const user = useAuth((s) => s.user);
  const loadMe = useAuth((s) => s.loadMe);
  return (
    <Modal title="个人资料" open={props.open} onCancel={props.onClose} footer={null} destroyOnHidden>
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
            if (user) await login(user.username, v.newPassword);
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
