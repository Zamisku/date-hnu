import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Input, List, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { conversationsApi } from '../api/conversations';
import { useAuth } from '../store/auth';

export function MessagesPage() {
  const me = useAuth((s) => s.user);
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState('');
  const withUser = params.get('with');
  const openId = params.get('id');

  const list = useQuery({
    queryKey: ['conversations'],
    queryFn: conversationsApi.list,
    refetchInterval: 10_000,
  });
  const thread = useQuery({
    queryKey: ['messages', openId],
    queryFn: () => conversationsApi.messages(openId ?? ''),
    enabled: !!openId,
    refetchInterval: 5_000,
  });

  useEffect(() => {
    if (!withUser) return;
    let cancelled = false;
    conversationsApi
      .open(withUser)
      .then((conversation) => {
        if (cancelled) return;
        setParams({ id: conversation.id }, { replace: true });
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      })
      .catch((error: unknown) => {
        if (!cancelled) message.error(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [withUser, queryClient, setParams]);

  const sendMut = useMutation({
    mutationFn: (body: string) => conversationsApi.send(openId ?? '', body),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['messages', openId] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const current = (list.data ?? []).find((item) => item.id === openId);

  return (
    <div style={{ display: 'flex', gap: 16, minHeight: 520 }}>
      <div style={{ width: 280, borderRight: '1px solid #30363d', paddingRight: 12 }}>
        <List
          dataSource={list.data ?? []}
          locale={{ emptyText: '还没有会话。从通讯录里发消息。' }}
          renderItem={(item) => (
            <List.Item
              style={{ cursor: 'pointer', background: item.id === openId ? 'rgba(255,255,255,0.08)' : undefined, paddingInline: 8 }}
              onClick={() => setParams({ id: item.id })}
            >
              <List.Item.Meta
                title={
                  <span>
                    {item.other.username}
                    {item.unread > 0 ? `（${item.unread}）` : ''}
                  </span>
                }
                description={item.lastBody || '还没有消息'}
              />
            </List.Item>
          )}
        />
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <Typography.Title level={5}>{current ? current.other.username : '选择一个会话'}</Typography.Title>
        <div style={{ flex: 1, overflow: 'auto', marginBottom: 12 }}>
          {(thread.data ?? []).map((item) => (
            <div key={item.id} style={{ textAlign: item.senderId === me?.id ? 'right' : 'left', marginBottom: 8 }}>
              <div
                style={{
                  display: 'inline-block',
                  maxWidth: '70%',
                  padding: '8px 12px',
                  borderRadius: 6,
                  background: item.senderId === me?.id ? '#f0f6fc' : 'transparent',
                  color: item.senderId === me?.id ? '#010409' : '#f0f6fc',
                  border: item.senderId === me?.id ? '1px solid transparent' : '1px solid #30363d',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {item.body}
              </div>
              <div style={{ fontSize: 12, color: '#8b949e' }}>{dayjs(item.createdAt).format('MM-DD HH:mm')}</div>
            </div>
          ))}
        </div>
        {openId && (
          <Input.Search
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="输入消息"
            enterButton="发送"
            onSearch={(value) => {
              const text = value.trim();
              if (text) sendMut.mutate(text);
            }}
            loading={sendMut.isPending}
          />
        )}
      </div>
    </div>
  );
}
