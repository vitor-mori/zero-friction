export interface FeedMessage { id: string; author: string; text: string; at: string; urgent?: boolean }

export function connectFeed(onMessage: (m: FeedMessage) => void, url = 'wss://feed.example.com/live') {
  const ws = new WebSocket(url);
  ws.addEventListener('message', (e) => onMessage(JSON.parse(String(e.data))));
  return ws;
}
