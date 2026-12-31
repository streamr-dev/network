import { Logger } from '@streamr/utils'
import { EventEmitter } from 'eventemitter3'
import { createPeerConnection } from '@/createPeerConnection'
import type { WebrtcConnectionParams } from '../../types/WebrtcConnectionParams'
import { createRandomConnectionId } from '../Connection'
import { IConnection, ConnectionID, ConnectionType } from '../IConnection'
import { EARLY_TIMEOUT } from './consts'
import { IWebrtcConnection, RtcDescription, WebrtcConnectionEvents } from './IWebrtcConnection'

type PeerConnection = ReturnType<typeof createPeerConnection>
type DataChannel = ReturnType<PeerConnection['createDataChannel']>

const logger = new Logger('WebrtcConnection')

export class WebrtcConnection extends EventEmitter<WebrtcConnectionEvents> implements IWebrtcConnection, IConnection {

    public connectionId = createRandomConnectionId()
    public readonly connectionType = ConnectionType.WEBRTC
    private readonly params: WebrtcConnectionParams
    private peerConnection?: PeerConnection
    private dataChannel?: DataChannel
    private readonly bufferThresholdHigh: number
    private readonly bufferThresholdLow: number
    private readonly earlyTimeout: NodeJS.Timeout
    private readonly messageQueue: Uint8Array[] = []
    private readonly pendingCandidates: { candidate: string, sdpMid: string }[] = []
    private closed = false
    private isOffering = false

    constructor(params: WebrtcConnectionParams) {
        super()
        this.params = params
        this.bufferThresholdHigh = params.bufferThresholdHigh ?? 2 ** 17
        this.bufferThresholdLow = params.bufferThresholdLow ?? 2 ** 15
        this.earlyTimeout = setTimeout(() => {
            this.doClose(false, 'timed out due to remote descriptor not being set')
        }, EARLY_TIMEOUT)
    }

    public start(isOffering: boolean): void {
        this.isOffering = isOffering
        const iceServers = (this.params.iceServers ?? []).map(({ url, port, username, password, tcp }) => ({
            urls: `${url}:${port}${tcp ? '?transport=tcp' : ''}`,
            username,
            credential: password
        }))
        const peer = createPeerConnection(iceServers, this.params)
        this.peerConnection = peer

        peer.onicecandidate = ({ candidate }) => {
            if (candidate?.candidate && candidate.sdpMid !== null) {
                this.emit('localCandidate', candidate.candidate, candidate.sdpMid)
            }
        }
        peer.onconnectionstatechange = () => {
            if (['closed', 'disconnected', 'failed'].includes(peer.connectionState)) {
                this.doClose(false)
            }
        }
        if (isOffering) {
            this.setupDataChannel(peer.createDataChannel('streamrDataChannel'))
            void this.sendLocalDescription(peer)
        } else {
            peer.ondatachannel = ({ channel }) => this.setupDataChannel(channel)
        }
    }

    private async sendLocalDescription(peer: PeerConnection): Promise<void> {
        try {
            await peer.setLocalDescription()
            if (!this.closed && peer.localDescription !== null) {
                this.emit('localDescription', peer.localDescription.sdp, peer.localDescription.type)
            }
        } catch (err) {
            logger.debug('Failed to set local description', { err })
            this.doClose(false, 'Failed to set local description')
        }
    }

    public async setRemoteDescription(description: string, type: string): Promise<void> {
        const peer = this.peerConnection
        const remoteType = type.toLowerCase()
        // The connector picks one offerer deterministically, even for simultaneous joins.
        if (!peer || (this.isOffering && remoteType === RtcDescription.OFFER)) {
            return
        }
        try {
            await peer.setRemoteDescription({ sdp: description, type: remoteType as RtcDescription })
        } catch (err) {
            logger.debug('Failed to set remote description', { err })
            this.doClose(false, 'Failed to set remote description')
            return
        }
        if (this.closed) {
            return
        }
        clearTimeout(this.earlyTimeout)
        for (const { candidate, sdpMid } of this.pendingCandidates.splice(0)) {
            this.addRemoteCandidate(candidate, sdpMid)
        }
        if (remoteType === RtcDescription.OFFER) {
            await this.sendLocalDescription(peer)
        }
    }

    public addRemoteCandidate(candidate: string, mid: string): void {
        const peer = this.peerConnection
        if (!peer) {
            return
        }
        // The RPC can deliver trickled candidates while setRemoteDescription is still pending.
        if (!peer.remoteDescription) {
            this.pendingCandidates.push({ candidate, sdpMid: mid })
            return
        }
        peer.addIceCandidate({ candidate: candidate.replace(/^a=(?=candidate:)/, ''), sdpMid: mid })
            .catch((err) => logger.debug('Failed to add ICE candidate', { err }))
    }

    public isOpen(): boolean {
        return !this.closed && this.dataChannel?.readyState === 'open'
    }

    public send(data: Uint8Array): void {
        if (!this.isOpen()) {
            return
        }
        if (this.messageQueue.length > 0 || this.dataChannel!.bufferedAmount >= this.bufferThresholdHigh) {
            this.messageQueue.push(data)
        } else {
            this.sendMessage(data)
        }
    }

    private sendMessage(data: Uint8Array): void {
        try {
            this.dataChannel!.send(data as Uint8Array<ArrayBuffer>)
        } catch (err) {
            logger.debug('Failed to send binary message', { err })
        }
    }

    private setupDataChannel(channel: DataChannel): void {
        this.dataChannel = channel
        channel.binaryType = 'arraybuffer'
        channel.bufferedAmountLowThreshold = this.bufferThresholdLow
        channel.onopen = () => this.emit('connected')
        channel.onclose = () => this.doClose(false, 'DataChannel closed')
        channel.onerror = (err) => logger.warn('Data channel error', { err })
        channel.onmessage = ({ data }) => {
            if (data instanceof ArrayBuffer) {
                this.emit('data', new Uint8Array(data))
            }
        }
        channel.onbufferedamountlow = () => {
            while (this.messageQueue.length > 0 && channel.bufferedAmount < this.bufferThresholdHigh) {
                this.sendMessage(this.messageQueue.shift()!)
            }
        }
    }

    public async close(gracefulLeave: boolean, reason?: string): Promise<void> {
        this.doClose(gracefulLeave, reason)
    }

    private doClose(gracefulLeave: boolean, reason?: string): void {
        if (this.closed) {
            return
        }
        this.closed = true
        clearTimeout(this.earlyTimeout)
        this.messageQueue.length = 0
        this.pendingCandidates.length = 0
        const channel = this.dataChannel
        const peer = this.peerConnection
        if (channel) {
            channel.onopen = null
            channel.onclose = null
            channel.onerror = null
            channel.onbufferedamountlow = null
            channel.onmessage = null
            channel.close()
        }
        if (peer) {
            peer.onconnectionstatechange = null
            peer.onicecandidate = null
            peer.ondatachannel = null
            peer.close()
        }
        this.dataChannel = undefined
        this.peerConnection = undefined
        this.emit('disconnected', gracefulLeave, undefined, reason)
        this.removeAllListeners()
    }

    public destroy(): void {
        this.removeAllListeners()
        this.doClose(false)
    }

    public setConnectionId(connectionId: ConnectionID): void {
        this.connectionId = connectionId
    }
}
