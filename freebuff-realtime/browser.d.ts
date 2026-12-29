export interface RealtimeClient {
  broadcast(event: string, data: unknown): boolean
  presence(data: unknown): boolean
  close(): void
}

export function connectRealtime(options: {
  ticketUrl?: string
  room: string
  getHeaders?: () => Record<string, string> | Promise<Record<string, string>>
  onMessage?: (message: unknown) => void
  onStatus?: (status: string) => void
  websocketUrl?: (url: string) => string
}): RealtimeClient
