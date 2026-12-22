import { Message, PeerDescriptor } from '../../generated/packages/dht/protos/DhtRpc'

/**
 * Why a connection ended, when it is known (gracefulLeave tells whether the remote left the network):
 * - 'remote-closed-idle-over-limit': the remote had more connections than its maxConnections, and its connection
 *   GC closed this one because it had been idle (and was not locked at the remote). The remote is still there.
 *   (Known from the remote's disconnect notice: the NORMAL mode is sent only by the connection GC.)
 */
export type DisconnectReason = 'remote-closed-idle-over-limit'

export interface TransportEvents {
    connected: (peerDescriptor: PeerDescriptor) => void
    disconnected: (peerDescriptor: PeerDescriptor, gracefulLeave: boolean, reason?: DisconnectReason) => void
    message: (message: Message) => void
}

export interface SendOptions {
    connect: boolean
    sendIfStopped: boolean
    bufferWhileConnecting: boolean
}

export const DEFAULT_SEND_OPTIONS = {
    connect: true,
    sendIfStopped: false,
    bufferWhileConnecting: true
}

export interface ITransport {
    on<T extends keyof TransportEvents>(eventName: T, listener: (message: Message) => void): void
    on<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor) => void): void
    on<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor, gracefulLeave: boolean,
        reason?: DisconnectReason) => void): void

    once<T extends keyof TransportEvents>(eventName: T, listener: (message: Message) => void): void
    once<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor) => void): void
    once<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor, 
        gracefulLeave: boolean, reason?: DisconnectReason) => void): void

    off<T extends keyof TransportEvents>(eventName: T, listener: (message: Message) => void): void
    off<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor) => void): void
    off<T extends keyof TransportEvents>(eventName: T, listener: (peerDescriptor: PeerDescriptor, gracefulLeave: boolean,
        reason?: DisconnectReason) => void): void

    send(msg: Message, opts?: SendOptions): Promise<void>
    getLocalPeerDescriptor(): PeerDescriptor
    stop(): void | Promise<void>
    getDiagnosticInfo(): Record<string, unknown>
}
