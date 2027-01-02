import type { WebrtcConnectionParams } from '../types/WebrtcConnectionParams'

export function createPeerConnection(iceServers: RTCIceServer[], _params: WebrtcConnectionParams): RTCPeerConnection {
    return new RTCPeerConnection({ iceServers })
}
