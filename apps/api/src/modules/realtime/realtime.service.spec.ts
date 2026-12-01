import type { Server } from 'socket.io';
import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  let service: RealtimeService;

  beforeEach(() => {
    service = new RealtimeService();
  });

  it('safely no-ops when server is not initialized', () => {
    expect(service.getServer()).toBeNull();
    expect(() =>
      service.emitToUser('u-1', 'notification:new', { id: 'n-1' }),
    ).not.toThrow();
    expect(() =>
      service.emitToConversation('c-1', ['u-1', 'u-2'], 'message:new', {}),
    ).not.toThrow();
    expect(() => service.leaveConversationRoom('u-1', 'c-1')).not.toThrow();
    expect(() => service.disconnectUser('u-1')).not.toThrow();
  });

  it('emits to user room, deduplicates conversation+member rooms, and evicts socketsLeave', () => {
    const emitMock = jest.fn();
    const toMock = jest.fn().mockReturnValue({ emit: emitMock });
    const socketsLeaveMock = jest.fn();
    const disconnectSocketsMock = jest.fn();
    const inMock = jest.fn().mockReturnValue({
      socketsLeave: socketsLeaveMock,
      disconnectSockets: disconnectSocketsMock,
    });

    const serverMock = {
      to: toMock,
      in: inMock,
    } as unknown as Server;

    service.setServer(serverMock);
    expect(service.getServer()).toBe(serverMock);

    service.emitToUser('u-1', 'notification:new', { id: 'n-1' });
    expect(toMock).toHaveBeenCalledWith('user:u-1');
    expect(emitMock).toHaveBeenCalledWith('notification:new', { id: 'n-1' });

    service.emitToConversation(
      'c-1',
      ['u-1', 'u-2', 'u-1', ''],
      'message:new',
      {
        id: 'm-1',
      },
    );
    expect(toMock).toHaveBeenCalledWith(['conv:c-1', 'user:u-1', 'user:u-2']);
    expect(emitMock).toHaveBeenCalledWith('message:new', { id: 'm-1' });

    service.leaveConversationRoom('u-2', 'c-1');
    expect(inMock).toHaveBeenCalledWith('user:u-2');
    expect(socketsLeaveMock).toHaveBeenCalledWith('conv:c-1');

    service.disconnectUser('u-2');
    expect(inMock).toHaveBeenCalledWith('user:u-2');
    expect(disconnectSocketsMock).toHaveBeenCalledWith(true);

    disconnectSocketsMock.mockClear();
    service.disconnectUser('');
    expect(disconnectSocketsMock).not.toHaveBeenCalled();
  });
});
