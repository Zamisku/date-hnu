import { useQuery } from '@tanstack/react-query';
import { Table } from 'antd';
import dayjs from 'dayjs';
import { auditApi, type AuditLogView } from '../api/audit';

export function AuditPage() {
  const logs = useQuery({ queryKey: ['audit-logs'], queryFn: auditApi.list });

  return (
    <>
      <Table<AuditLogView>
        rowKey="id"
        loading={logs.isLoading}
        dataSource={logs.data}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        columns={[
          {
            title: '时间',
            dataIndex: 'createdAt',
            width: 180,
            render: (v: string) => dayjs(v).format('YYYY-MM-DD HH:mm'),
          },
          {
            title: '操作者',
            width: 160,
            render: (_, row) => row.actor?.username ?? '—',
          },
          { title: '摘要', dataIndex: 'summary' },
        ]}
      />
    </>
  );
}
