import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Select, Space, Table } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { auditApi, type AuditLogView } from '../api/audit';
import { PageShell } from '../components/PageShell';

type AuditRow = AuditLogView & {
  entityType?: string;
  entityId?: string;
};

function detailText(row: AuditRow): string {
  return JSON.stringify(
    {
      id: row.id,
      action: row.action,
      summary: row.summary,
      createdAt: row.createdAt,
      actor: row.actor,
      entityType: row.entityType ?? null,
      entityId: row.entityId ?? null,
    },
    null,
    2,
  );
}

export function AuditPage() {
  const logs = useQuery({ queryKey: ['audit-logs'], queryFn: auditApi.list });
  const [action, setAction] = useState<string>();
  const [actorId, setActorId] = useState<string>();
  const [open, setOpen] = useState<AuditRow | null>(null);

  const rows = useMemo(() => (logs.data ?? []) as AuditRow[], [logs.data]);
  const actionOptions = useMemo(
    () => [...new Set(rows.map((row) => row.action))].map((value) => ({ value, label: value })),
    [rows],
  );
  const actorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.actor) map.set(row.actor.id, row.actor.username);
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }));
  }, [rows]);
  const filtered = rows.filter((row) => {
    if (action && row.action !== action) return false;
    if (actorId && row.actor?.id !== actorId) return false;
    return true;
  });

  return (
    <PageShell title="操作日志" subtitle="只追加的审计记录" maxWidth={1120}>
      <Space style={{ marginBottom: 18 }} wrap>
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="全部动作"
          style={{ width: 240 }}
          value={action}
          onChange={setAction}
          options={actionOptions}
          aria-label="按动作筛选"
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="全部操作者"
          style={{ width: 180 }}
          value={actorId}
          onChange={setActorId}
          options={actorOptions}
          aria-label="按操作者筛选"
        />
      </Space>
      <Table<AuditRow>
        rowKey="id"
        loading={logs.isLoading}
        dataSource={filtered}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        columns={[
          {
            title: '时间',
            dataIndex: 'createdAt',
            width: 180,
            render: (value: string) => <span className="mono tabular-nums">{dayjs(value).format('YYYY-MM-DD HH:mm:ss')}</span>,
          },
          {
            title: '操作者',
            width: 140,
            render: (_, row) => row.actor?.username ?? '—',
          },
          {
            title: '动作',
            dataIndex: 'action',
            width: 220,
            render: (value: string) => <span className="mono">{value}</span>,
          },
          { title: '摘要', dataIndex: 'summary' },
          {
            title: '',
            width: 88,
            render: (_, row) => (
              <Button size="small" type="link" onClick={() => setOpen(row)}>
                详情
              </Button>
            ),
          },
        ]}
      />
      <Modal title="日志详情" open={!!open} onCancel={() => setOpen(null)} footer={null} destroyOnHidden>
        {open ? (
          <pre
            className="mono"
            style={{
              margin: 0,
              padding: 16,
              overflow: 'auto',
              color: 'var(--ink-1)',
              fontSize: 12.5,
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap',
              background: 'var(--bg-tinted)',
              borderRadius: 12,
            }}
          >
            {detailText(open)}
          </pre>
        ) : null}
      </Modal>
    </PageShell>
  );
}
