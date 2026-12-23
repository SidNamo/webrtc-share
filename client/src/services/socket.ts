import { io, Socket } from 'socket.io-client';

type AckResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export const socket: Socket = io({
  autoConnect: true,
  transports: ['websocket', 'polling'],
});

export function emitRequest<T>(event: string, payload: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket.connected) {
      reject(new Error('서버에 연결되어 있지 않습니다.'));
      return;
    }
    socket.timeout(8000).emit(
      event,
      payload,
      (timeoutError: Error | null, response?: AckResponse<T>) => {
        if (timeoutError) {
          reject(new Error('서버 응답 시간이 초과되었습니다.'));
          return;
        }
        if (!response) {
          reject(new Error('서버 응답이 올바르지 않습니다.'));
          return;
        }
        if (!response.ok) {
          reject(new Error(response.error));
          return;
        }
        resolve(response.data);
      },
    );
  });
}
