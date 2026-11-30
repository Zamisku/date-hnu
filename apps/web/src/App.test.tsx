import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, Card, ConfigProvider, Radio } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { useAuth } from './store/auth';
import { shellTheme } from './theme';

describe('App smoke test', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    window.history.pushState({}, '', '/');
  });

  it('redirects unauthenticated root to /login and toggles register mode', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole('heading', { name: '大数据实验室项目管理平台' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '登录' })).toBeInTheDocument();
    expect(screen.getByLabelText('用户名')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '注册' }));
    expect(screen.getByRole('heading', { name: '注册' })).toBeInTheDocument();
    expect(screen.getByLabelText('邮箱')).toBeInTheDocument();
  });

  it('renders Ant Design v6 themed Card, Radio, and Button without errors', () => {
    render(
      <ConfigProvider locale={zhCN} theme={shellTheme(false)}>
        <Card hoverable title="测试卡片">
          <Radio.Group defaultValue="a">
            <Radio value="a">选项A</Radio>
            <Radio value="b">选项B</Radio>
          </Radio.Group>
          <Button type="primary">确认</Button>
        </Card>
      </ConfigProvider>,
    );

    expect(screen.getByText('测试卡片')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '选项A' })).toBeChecked();
    expect(screen.getByRole('button', { name: /确\s*认/ })).toBeInTheDocument();
  });
});
