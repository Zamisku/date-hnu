import { TeamOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, List, Modal, Popconfirm, Select, Space, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import {
  conversationsApi,
  type ConversationUpdatedEvent,
  type ConversationView,
  type MessageView,
} from '../api/conversations';
import { usersApi } from '../api/users';
import { ArrowUpIcon, ChatIcon, PlusIcon, SearchIcon } from '../components/Icons';
import { getSocket } from '../lib/socket';
import { useAuth } from '../store/auth';
import styles from './MessagesPage.module.css';

function isGroupConversation(conv: ConversationView): boolean {
  return conv.type === 'group';
}

function conversationTitle(conv: ConversationView, currentUserId?: string): string {
  if (isGroupConversation(conv)) {
    return conv.name?.trim() || conv.other?.username || '群聊';
  }
  if (conv.other?.username) return conv.other.username;
  const peer = conv.members?.find((m) => m.id !== currentUserId);
  return peer?.username ?? '私聊';
}

function conversationUnread(conv: ConversationView): number {
  return conv.unreadCount ?? conv.unread ?? 0;
}

function conversationLastBody(conv: ConversationView): string {
  return conv.lastMessage?.body ?? conv.lastBody ?? '';
}

function conversationTime(conv: ConversationView): string {
  const raw = conv.lastMessage?.createdAt ?? conv.lastMessageAt ?? conv.updatedAt;
  if (!raw) return '';
  const value = dayjs(raw);
  return value.isSame(dayjs(), 'day') ? value.format('HH:mm') : value.format('MM-DD');
}

export function MessagesPage() {
  const me = useAuth((s) => s.user);
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createPickerQuery, setCreatePickerQuery] = useState('');
  const [dmOpen, setDmOpen] = useState(false);
  const [dmQuery, setDmQuery] = useState('');
  const [dmUserId, setDmUserId] = useState<string>();
  const [membersOpen, setMembersOpen] = useState(false);
  const [addPickerQuery, setAddPickerQuery] = useState('');
  const [addUserIds, setAddUserIds] = useState<string[]>([]);
  const [createForm] = Form.useForm<{ name: string; memberIds: string[] }>();
  const threadEndRef = useRef<HTMLDivElement>(null);

  const withUser = params.get('with');
  const openId = params.get('id');

  const list = useQuery({
    queryKey: ['conversations'],
    queryFn: conversationsApi.list,
  });

  const thread = useQuery({
    queryKey: ['messages', openId],
    queryFn: () => conversationsApi.messages(openId ?? ''),
    enabled: !!openId,
  });

  const createPicker = useQuery({
    queryKey: ['users-picker', 'create-group', createPickerQuery],
    queryFn: () => usersApi.picker(createPickerQuery),
    enabled: createOpen,
  });

  const dmPicker = useQuery({
    queryKey: ['users-picker', 'create-dm', dmQuery],
    queryFn: () => usersApi.picker(dmQuery),
    enabled: dmOpen,
  });

  const current = useMemo(
    () => (list.data ?? []).find((item) => item.id === openId),
    [list.data, openId],
  );

  const isCurrentGroup = !!current && isGroupConversation(current);
  const isGroupOwner = isCurrentGroup && !!me && current.ownerId === me.id;

  const addMemberPicker = useQuery({
    queryKey: ['users-picker', 'add-members', addPickerQuery],
    queryFn: () => usersApi.picker(addPickerQuery),
    enabled: membersOpen && isGroupOwner,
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

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const joinActive = () => {
      if (openId) {
        socket.emit('conversation:join', { conversationId: openId });
      }
    };

    const onMessageNew = (incoming: MessageView) => {
      const targetId = incoming.conversationId;
      if (openId && (!targetId || targetId === openId)) {
        queryClient.setQueryData<MessageView[]>(['messages', openId], (prev) => {
          const existing = prev ?? [];
          if (existing.some((item) => item.id === incoming.id)) return existing;
          return [...existing, incoming];
        });
        if (incoming.senderId !== me?.id) {
          socket.emit('conversation:read', { conversationId: openId });
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };

    const onConversationUpdated = (event: ConversationUpdatedEvent) => {
      const targetId = event.conversationId ?? event.id;
      if (targetId && (event.unreadCount === 0 || event.unread === 0)) {
        queryClient.setQueryData<ConversationView[]>(['conversations'], (prev) =>
          prev?.map((item) =>
            item.id === targetId ? { ...item, unreadCount: 0, unread: 0 } : item,
          ),
        );
        if (targetId === openId) {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };

    joinActive();
    socket.on('connect', joinActive);
    socket.on('message:new', onMessageNew);
    socket.on('conversation:updated', onConversationUpdated);

    return () => {
      socket.off('connect', joinActive);
      socket.off('message:new', onMessageNew);
      socket.off('conversation:updated', onConversationUpdated);
    };
  }, [openId, me?.id, queryClient]);

  useEffect(() => {
    if (!openId) return;
    threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [openId, thread.data?.length]);

  const sendMut = useMutation({
    mutationFn: (body: string) => conversationsApi.send(openId ?? '', body),
    onSuccess: (created) => {
      setDraft('');
      if (openId) {
        queryClient.setQueryData<MessageView[]>(['messages', openId], (prev) => {
          const existing = prev ?? [];
          if (existing.some((item) => item.id === created.id)) return existing;
          return [...existing, created];
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const createGroupMut = useMutation({
    mutationFn: (payload: { name: string; memberIds: string[] }) =>
      conversationsApi.createGroup(payload),
    onSuccess: (created) => {
      message.success('群聊已创建');
      setCreateOpen(false);
      setCreatePickerQuery('');
      createForm.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      setParams({ id: created.id });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const openDmMut = useMutation({
    mutationFn: (userId: string) => conversationsApi.open(userId),
    onSuccess: (created) => {
      message.success('已打开私聊');
      setDmOpen(false);
      setDmQuery('');
      setDmUserId(undefined);
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      setParams({ id: created.id });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const addMembersMut = useMutation({
    mutationFn: (vars: { conversationId: string; userIds: string[] }) =>
      conversationsApi.addMembers(vars.conversationId, vars.userIds),
    onSuccess: () => {
      message.success('已添加成员');
      setAddUserIds([]);
      setAddPickerQuery('');
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const removeMemberMut = useMutation({
    mutationFn: (vars: { conversationId: string; userId: string; isSelf: boolean }) =>
      conversationsApi.removeMember(vars.conversationId, vars.userId),
    onSuccess: (_data, vars) => {
      if (vars.isSelf) {
        message.success('已退出群聊');
        setMembersOpen(false);
        setParams({});
      } else {
        message.success('已移除成员');
      }
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  function selectConversation(item: ConversationView) {
    setParams({ id: item.id });
    if (conversationUnread(item) > 0) {
      const socket = getSocket();
      if (socket?.connected) {
        socket.emit('conversation:read', { conversationId: item.id });
      } else {
        void conversationsApi.markRead(item.id).catch(() => undefined);
      }
      queryClient.setQueryData<ConversationView[]>(['conversations'], (prev) =>
        prev?.map((conv) =>
          conv.id === item.id ? { ...conv, unreadCount: 0, unread: 0 } : conv,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    }
  }

  const memberNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of current?.members ?? []) {
      map.set(member.id, member.username);
    }
    return map;
  }, [current?.members]);

  const existingMemberIds = useMemo(
    () => new Set((current?.members ?? []).map((m) => m.id)),
    [current?.members],
  );

  const createOptions = useMemo(
    () =>
      (createPicker.data ?? [])
        .filter((u) => u.id !== me?.id)
        .map((u) => ({ value: u.id, label: `${u.username} (${u.email})` })),
    [createPicker.data, me?.id],
  );

  const dmOptions = useMemo(
    () =>
      (dmPicker.data ?? [])
        .filter((u) => u.id !== me?.id)
        .map((u) => ({ value: u.id, label: `${u.username} (${u.email})` })),
    [dmPicker.data, me?.id],
  );

  const addMemberOptions = useMemo(
    () =>
      (addMemberPicker.data ?? [])
        .filter((u) => !existingMemberIds.has(u.id))
        .map((u) => ({ value: u.id, label: `${u.username} (${u.email})` })),
    [addMemberPicker.data, existingMemberIds],
  );

  const visibleConversations = useMemo(() => {
    const items = list.data ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const title = conversationTitle(item, me?.id).toLowerCase();
      const body = conversationLastBody(item).toLowerCase();
      return title.includes(q) || body.includes(q);
    });
  }, [list.data, query, me?.id]);

  const currentMemberCount = current?.members?.length ?? 0;

  function submitDraft(raw: string) {
    const text = raw.trim();
    if (!text || !openId) return;
    sendMut.mutate(text);
  }

  return (
    <div className={styles.split}>
      <aside className={styles.rail}>
        <div className={styles.railHead}>
          <div className={styles.railTitleRow}>
            <h2 className={styles.railTitle}>会话列表</h2>
          </div>
          <div className={styles.railActions}>
            <button type="button" className={styles.pillGhost} onClick={() => setDmOpen(true)}>
              <ChatIcon width={14} height={14} />
              新建私信
            </button>
            <button type="button" className={styles.pill} onClick={() => setCreateOpen(true)}>
              <PlusIcon width={14} height={14} />
              新建群聊
            </button>
          </div>
          <label className={styles.search}>
            <SearchIcon width={14} height={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索会话"
              aria-label="搜索会话"
            />
          </label>
        </div>
        <div className={styles.list}>
          {visibleConversations.length === 0 ? (
            <p className={styles.empty}>还没有会话。从通讯录发起私聊或新建群聊。</p>
          ) : (
            visibleConversations.map((item) => {
              const unread = conversationUnread(item);
              const title = conversationTitle(item, me?.id);
              const group = isGroupConversation(item);
              const memberCount = item.members?.length ?? 0;
              const active = item.id === openId;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? `${styles.conv} ${styles.convActive}` : styles.conv}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => selectConversation(item)}
                >
                  <span className={styles.convTop}>
                    {group ? <span className={styles.kind}>群聊</span> : null}
                    <span className={styles.convName}>{title}</span>
                    {group && memberCount > 0 ? <span className={styles.kind}>{memberCount}</span> : null}
                    {unread > 0 ? <span className={styles.badge}>{unread > 99 ? '99+' : unread}</span> : null}
                    <span className={`${styles.convTime} mono tabular-nums`}>{conversationTime(item)}</span>
                  </span>
                  <span className={styles.snippet}>{conversationLastBody(item) || '还没有消息'}</span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className={styles.thread}>
        <header className={styles.threadHead}>
          <div>
            <h2 className={styles.threadTitle}>
              {current ? conversationTitle(current, me?.id) : '选择一个会话'}
              {isCurrentGroup ? <span className={styles.threadMeta}>{currentMemberCount} 人</span> : null}
            </h2>
          </div>
          {isCurrentGroup ? (
            <Button icon={<TeamOutlined />} onClick={() => setMembersOpen(true)}>
              群成员 ({currentMemberCount})
            </Button>
          ) : null}
        </header>

        {openId ? (
          <div className={styles.scroller}>
            {(thread.data ?? []).map((item) => {
              const isMine = item.senderId === me?.id;
              const senderName =
                item.sender?.username ??
                memberNameById.get(item.senderId) ??
                (isMine ? me?.username : current?.other?.username);
              return (
                <div key={item.id} className={isMine ? `${styles.msg} ${styles.msgMine}` : styles.msg}>
                  {isCurrentGroup && senderName ? <div className={styles.sender}>{senderName}</div> : null}
                  <div className={isMine ? `${styles.bubble} ${styles.bubbleMine}` : `${styles.bubble} ${styles.bubbleOther}`}>
                    {item.body}
                  </div>
                  <div className={`${styles.stamp} mono tabular-nums`}>{dayjs(item.createdAt).format('MM-DD HH:mm')}</div>
                </div>
              );
            })}
            <div ref={threadEndRef} />
          </div>
        ) : (
          <div className={styles.blank}>从左侧选择会话，或新建私信与群聊</div>
        )}

        {openId ? (
          <form
            className={styles.composerWrap}
            onSubmit={(event) => {
              event.preventDefault();
              submitDraft(draft);
            }}
          >
            <div className={`omni-shell ${styles.composer}`}>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="输入消息"
                aria-label="输入消息"
              />
              <button
                type="submit"
                className={styles.send}
                aria-label="发送"
                disabled={!draft.trim() || sendMut.isPending}
              >
                <ArrowUpIcon />
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <Modal
        title="新建私信"
        open={dmOpen}
        onCancel={() => {
          setDmOpen(false);
          setDmQuery('');
          setDmUserId(undefined);
        }}
        footer={null}
        destroyOnHidden
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Select
            showSearch
            filterOption={false}
            placeholder="搜索并选择联系人"
            loading={dmPicker.isFetching}
            value={dmUserId}
            onChange={setDmUserId}
            onSearch={setDmQuery}
            options={dmOptions}
          />
          <Button
            type="primary"
            block
            disabled={!dmUserId}
            loading={openDmMut.isPending}
            onClick={() => dmUserId && openDmMut.mutate(dmUserId)}
          >
            开始私聊
          </Button>
        </div>
      </Modal>

      <Modal
        title="新建群聊"
        open={createOpen}
        onCancel={() => {
          setCreateOpen(false);
          setCreatePickerQuery('');
        }}
        footer={null}
        destroyOnHidden
      >
        <Form
          form={createForm}
          layout="vertical"
          onFinish={(values) => {
            const name = values.name.trim();
            if (!name) return;
            createGroupMut.mutate({ name, memberIds: values.memberIds });
          }}
        >
          <Form.Item
            name="name"
            label="群聊名称"
            rules={[
              { required: true, whitespace: true, message: '请输入群聊名称' },
              { max: 100, message: '群聊名称最多 100 个字符' },
            ]}
          >
            <Input maxLength={100} placeholder="例如：项目讨论组" />
          </Form.Item>
          <Form.Item
            name="memberIds"
            label="选择成员"
            rules={[{ required: true, type: 'array', min: 1, message: '请至少选择一名成员' }]}
          >
            <Select
              mode="multiple"
              showSearch
              filterOption={false}
              placeholder="搜索并选择成员"
              loading={createPicker.isFetching}
              onSearch={setCreatePickerQuery}
              options={createOptions}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createGroupMut.isPending} block>
            创建群聊
          </Button>
        </Form>
      </Modal>

      <Drawer
        title={current ? `${conversationTitle(current, me?.id)} · 群成员 (${currentMemberCount})` : '群成员'}
        open={membersOpen && isCurrentGroup}
        onClose={() => {
          setMembersOpen(false);
          setAddUserIds([]);
          setAddPickerQuery('');
        }}
        destroyOnHidden
      >
        {current && isCurrentGroup && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {isGroupOwner && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Typography.Text strong>添加成员</Typography.Text>
                <Select
                  mode="multiple"
                  showSearch
                  filterOption={false}
                  placeholder="搜索用户并添加到群聊"
                  value={addUserIds}
                  onChange={setAddUserIds}
                  onSearch={setAddPickerQuery}
                  loading={addMemberPicker.isFetching}
                  options={addMemberOptions}
                />
                <Button
                  type="primary"
                  disabled={addUserIds.length === 0}
                  loading={addMembersMut.isPending}
                  onClick={() =>
                    addMembersMut.mutate({ conversationId: current.id, userIds: addUserIds })
                  }
                >
                  添加
                </Button>
              </div>
            )}

            <List
              dataSource={current.members ?? []}
              renderItem={(member) => {
                const memberIsOwner = member.id === current.ownerId || member.role === 'owner';
                return (
                  <List.Item
                    actions={
                      isGroupOwner && !memberIsOwner
                        ? [
                            <Popconfirm
                              key="remove"
                              title={`确定将 ${member.username} 移出群聊？`}
                              onConfirm={() =>
                                removeMemberMut.mutate({
                                  conversationId: current.id,
                                  userId: member.id,
                                  isSelf: false,
                                })
                              }
                            >
                              <Button type="link" danger size="small">
                                移除
                              </Button>
                            </Popconfirm>,
                          ]
                        : undefined
                    }
                  >
                    <List.Item.Meta
                      title={
                        <Space size={6}>
                          <span>{member.username}</span>
                          {memberIsOwner && <Tag color="blue">群主</Tag>}
                          {member.id === me?.id && <Tag>我</Tag>}
                        </Space>
                      }
                      description={member.email}
                    />
                  </List.Item>
                );
              }}
            />

            {!isGroupOwner && me && (
              <Popconfirm
                title="确定退出该群聊？"
                onConfirm={() =>
                  removeMemberMut.mutate({
                    conversationId: current.id,
                    userId: me.id,
                    isSelf: true,
                  })
                }
              >
                <Button danger block loading={removeMemberMut.isPending}>
                  退出群聊
                </Button>
              </Popconfirm>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
