import { waitForEvent } from '@streamr/utils'
import { WebrtcConnection } from '../../src/connection/webrtc/WebrtcConnection'
import { createMockPeerDescriptor } from '../utils/utils'

describe('WebrtcConnection', () => {

    let connection: WebrtcConnection

    beforeEach(() => {
        const peerDescriptor = createMockPeerDescriptor()
        connection = new WebrtcConnection({
            remotePeerDescriptor: peerDescriptor
        })
    })

    afterEach(() => {
        connection.close(true)
    })

    it('Disconnects early if remote descriptor is not set', async () => {
        connection.start(true)
        await waitForEvent(connection, 'disconnected', 5001, (_graceful: boolean, _code: number, reason: string) => {
            expect(reason).toBe('timed out due to remote descriptor not being set')
            return true
        })
    })

    it('accepts a legacy candidate before the offer and drains queued messages in order', async () => {
        const answerer = new WebrtcConnection({
            remotePeerDescriptor: createMockPeerDescriptor(),
            bufferThresholdHigh: 1024,
            bufferThresholdLow: 256
        })
        try {
            const offer = waitForEvent(connection, 'localDescription')
            const firstCandidate = waitForEvent(connection, 'localCandidate')
            const opened = Promise.all([waitForEvent(connection, 'connected'), waitForEvent(answerer, 'connected')])
            answerer.on('localDescription', (sdp, type) => connection.setRemoteDescription(sdp, type))
            answerer.on('localCandidate', (candidate, mid) => connection.addRemoteCandidate(candidate, mid))
            answerer.start(false)
            connection.start(true)
            const [candidate, mid]: string[] = await firstCandidate
            answerer.addRemoteCandidate(`a=${candidate}`, mid)
            const [sdp, type] = await offer
            await answerer.setRemoteDescription(sdp, type)
            await opened

            const received: number[] = []
            const delivered = waitForEvent(connection, 'data', 5000, (data: Uint8Array) => {
                received.push(data[0])
                return received.length === 32
            })
            for (let i = 0; i < 32; i++) {
                answerer.send(new Uint8Array(1024).fill(i))
            }
            await delivered
            expect(received).toEqual(Array.from({ length: 32 }, (_, i) => i))
        } finally {
            answerer.destroy()
        }
    }, 15000)

    if (!('RTCPeerConnection' in globalThis)) {
        it('uses the configured UDP port range and message size in Node', async () => {
            const peer = new WebrtcConnection({
                remotePeerDescriptor: createMockPeerDescriptor(),
                portRange: { min: 40020, max: 40039 },
                maxMessageSize: 262144
            })
            try {
                const description = waitForEvent(peer, 'localDescription')
                const candidate = waitForEvent(peer, 'localCandidate')
                peer.start(true)
                const [[sdp], [line]] = await Promise.all([description, candidate])
                expect(sdp).toContain('a=max-message-size:262144')
                const port = Number(line.split(' ')[5])
                expect(port).toBeGreaterThanOrEqual(40020)
                expect(port).toBeLessThanOrEqual(40039)
            } finally {
                peer.destroy()
            }
        })
    }
})
