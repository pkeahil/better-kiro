// The page's connection to the server's event stream: one WebSocket that
// carries the events of every session the page is subscribed to. The messages
// are described in server/src/kiro_acp/gateway.py.
//
// This class only handles the connection. It has no Solid or DOM code, so it
// can be tested on its own. What to do with the events is up to the handlers.
//
// What it does:
// - Opens the connection, and reopens it if it drops, waiting longer after
//   each failed attempt.
// - Treats a long silence as a dead connection. The server sends a heartbeat
//   regularly, because a browser can't see the WebSocket's own pings.
// - Remembers, for each subscribed session, the last event id and the epoch
//   it has seen. After a reconnect it subscribes again with those, so the
//   server sends only what was missed, or says "start from scratch" if the
//   server has forgotten the session in the meantime.
import type { ServerEvent } from './api.ts'

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export interface GatewayHandlers {
  onStatus: (status: ConnectionStatus) => void
  // The server accepted a subscription. If fromStart is true, the page's saved
  // events for this session can't be continued and must be discarded. The
  // events that follow then begin at the first one.
  onSubscribed: (session: string, epoch: string, fromStart: boolean) => void
  onEvent: (session: string, event: ServerEvent) => void
  // The events the page missed have all arrived. Later events are live.
  onCaughtUp: (session: string) => void
  // session is null for errors that aren't about one session.
  onError: (session: string | null, code: string, message: string) => void
}

interface Subscription {
  after: number // id of the last event received, 0 for none
  epoch: string | null // the epoch those events belong to, null for none
}

const FIRST_RETRY_DELAY_MS = 500
const MAX_RETRY_DELAY_MS = 30_000

// The server says how often it sends a heartbeat. Silence for this many of
// those intervals means the connection is dead.
const MISSED_HEARTBEATS = 2.2

export class GatewayClient {
  private readonly url: string
  private readonly handlers: GatewayHandlers

  private socket: WebSocket | null = null
  private status: ConnectionStatus = 'closed'
  private wanted = false // between connect() and close()
  private subscriptions = new Map<string, Subscription>()

  private heartbeatMs = 25_000
  private failedAttempts = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null

  constructor(url: string, handlers: GatewayHandlers) {
    this.url = url
    this.handlers = handlers
  }

  connect(): void {
    if (this.wanted) return
    this.wanted = true
    this.open('connecting')
  }

  // Closes the connection for good. connect() starts over.
  close(): void {
    this.wanted = false
    this.clearTimers()
    this.dropSocket()
    this.subscriptions.clear()
    this.setStatus('closed')
  }

  // Start receiving a session's events, from the beginning. The server loads
  // the session from Kiro if it isn't loaded yet. Once the connection is up,
  // the subscription survives drops by itself.
  subscribe(session: string): void {
    if (this.subscriptions.has(session)) return
    this.subscriptions.set(session, { after: 0, epoch: null })
    this.sendSubscribe(session)
  }

  unsubscribe(session: string): void {
    if (this.subscriptions.delete(session)) this.send({ op: 'unsubscribe', session })
  }

  // Skips the wait before the next attempt, for example when the browser
  // reports that it is back online.
  retryNow(): void {
    if (!this.retryTimer) return
    clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.open('reconnecting')
  }

  // ---- connection ---------------------------------------------------------

  private open(status: ConnectionStatus): void {
    this.setStatus(status)

    const socket = new WebSocket(this.url)
    this.socket = socket

    // A socket that has been replaced may still deliver late events.
    socket.onmessage = (event) => {
      if (socket === this.socket && typeof event.data === 'string') this.onMessage(event.data)
    }
    // A failed attempt is reported with an error event, and some
    // implementations send no close event after it, so either one counts. If
    // both arrive, the second is ignored, because the socket is dropped first.
    socket.onclose = () => {
      if (socket === this.socket) this.onLost()
    }
    socket.onerror = () => {
      if (socket === this.socket) this.onLost()
    }
  }

  private onLost(): void {
    this.dropSocket()
    this.clearTimers()
    if (!this.wanted) return

    this.failedAttempts += 1
    this.setStatus('reconnecting')
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.open('reconnecting')
    }, this.retryDelay())
  }

  // Doubles after each failure up to a limit. A random part keeps many pages
  // from retrying at the same moment after the server comes back.
  private retryDelay(): number {
    const base = Math.min(MAX_RETRY_DELAY_MS, FIRST_RETRY_DELAY_MS * 2 ** (this.failedAttempts - 1))
    return base * (0.5 + Math.random() / 2)
  }

  private dropSocket(): void {
    const socket = this.socket
    this.socket = null // so its late events are ignored
    if (socket) {
      try {
        socket.close()
      } catch {
        // already closed
      }
    }
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.watchdogTimer) clearTimeout(this.watchdogTimer)
    this.retryTimer = null
    this.watchdogTimer = null
  }

  // Called for every message. If nothing arrives for too long, the connection
  // is treated as lost, even if the browser thinks it is still open.
  private resetWatchdog(): void {
    if (this.watchdogTimer) clearTimeout(this.watchdogTimer)
    this.watchdogTimer = setTimeout(() => this.onLost(), this.heartbeatMs * MISSED_HEARTBEATS)
  }

  private setStatus(status: ConnectionStatus): void {
    if (status === this.status) return
    this.status = status
    this.handlers.onStatus(status)
  }

  // ---- messages -----------------------------------------------------------

  private send(message: object): void {
    // Subscriptions made before the connection is ready are sent when it is.
    if (this.status === 'connected' && this.socket) this.socket.send(JSON.stringify(message))
  }

  private sendSubscribe(session: string): void {
    const subscription = this.subscriptions.get(session)
    if (subscription) {
      this.send({ op: 'subscribe', session, after: subscription.after, epoch: subscription.epoch })
    }
  }

  private onMessage(text: string): void {
    let message
    try {
      message = JSON.parse(text)
    } catch {
      return
    }

    this.resetWatchdog()

    switch (message.op) {
      case 'hello':
        this.heartbeatMs = message.heartbeatMs
        this.failedAttempts = 0
        this.resetWatchdog()
        this.setStatus('connected')
        // Subscribing again with what the page already has is how it resumes.
        for (const session of this.subscriptions.keys()) this.sendSubscribe(session)
        break

      case 'subscribed': {
        const subscription = this.subscriptions.get(message.session)
        if (!subscription) break // unsubscribed in the meantime
        subscription.epoch = message.epoch
        if (message.fromStart) subscription.after = 0
        this.handlers.onSubscribed(message.session, message.epoch, message.fromStart)
        break
      }

      case 'event': {
        const subscription = this.subscriptions.get(message.session)
        if (!subscription) break
        subscription.after = Math.max(subscription.after, message.id)
        this.handlers.onEvent(message.session, { id: message.id, type: message.type, data: message.data })
        break
      }

      case 'caught_up':
        if (this.subscriptions.has(message.session)) this.handlers.onCaughtUp(message.session)
        break

      case 'error':
        this.handlers.onError(message.session ?? null, message.code, message.message)
        break

      // 'heartbeat' needs nothing beyond resetting the watchdog, done above.
    }
  }
}
