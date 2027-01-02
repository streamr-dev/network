import { nonstandard, RTCPeerConnection, type RTCIceServer } from '@webrtc-node/webrtc'
import type { WebrtcConnectionParams } from '../types/WebrtcConnectionParams'

export function createPeerConnection(iceServers: RTCIceServer[], { portRange, maxMessageSize }: WebrtcConnectionParams): RTCPeerConnection {
    const connection = new RTCPeerConnection({ iceServers })
    nonstandard.configurePeerConnection(connection, {
        maxMessageSize: maxMessageSize ?? 1048576,
        ...(portRange !== undefined && { portRange })
    })
    return connection
}
