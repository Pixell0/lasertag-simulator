export function createRealtimeTicket(
  env: { REALTIME?: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } } },
  options: { room: string; userId: string; origin: string; publish?: boolean; presence?: boolean; ttlSeconds?: number },
): Promise<{ ticket: string; expiresAt: number; websocketUrl: string }>

export function publishRealtime(
  env: { REALTIME?: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } } },
  options: { room: string; event: string; data: unknown },
): Promise<void>
