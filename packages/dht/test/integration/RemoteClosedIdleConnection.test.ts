/**
 * A node with more connections than its maxConnections closes connections that have been idle and are not locked
 * at its end (ConnectionManager's connection GC), and tells the other side with a NORMAL disconnect notice. The
 * other side may hold that node as a k-bucket neighbor: the node is still there, so it stays a neighbor, without
 * a connection until one is needed again.
 */
import { until, waitForEvent } from '@streamr/utils'
import { ConnectionManager } from '../../src/connection/ConnectionManager'
import { LatencyType, Simulator } from '../../src/connection/simulator/Simulator'
import { DhtNode } from '../../src/dht/DhtNode'
import { toNodeId } from '../../src/identifiers'
import { DisconnectMode, PeerDescriptor } from '../../generated/packages/dht/protos/DhtRpc'
import { createMockConnectionDhtNode } from '../utils/utils'

describe('Remote closes an idle connection', () => {

    let simulator: Simulator
    let entryPoint: DhtNode
    let node: DhtNode
    let remote: DhtNode

    const getTransport = (dhtNode: DhtNode): ConnectionManager => (dhtNode as any).transport
    const isNeighbor = (dhtNode: DhtNode, other: DhtNode) => dhtNode.getNeighbors().some((n) => toNodeId(n) === other.getNodeId())

    // what the remote's connection GC does to an idle connection
    const closeAsIdleAtRemote = async () => {
        await (getTransport(remote) as any).gracefullyDisconnectAsync(node.getLocalPeerDescriptor(), DisconnectMode.NORMAL)
    }

    beforeEach(async () => {
        simulator = new Simulator(LatencyType.NONE)
        entryPoint = await createMockConnectionDhtNode(simulator)
        await entryPoint.joinDht([entryPoint.getLocalPeerDescriptor()])
        node = await createMockConnectionDhtNode(simulator)
        remote = await createMockConnectionDhtNode(simulator)
        await node.joinDht([entryPoint.getLocalPeerDescriptor()])
        await remote.joinDht([entryPoint.getLocalPeerDescriptor()])
        await until(() => isNeighbor(node, remote) && getTransport(node).hasConnection(remote.getNodeId()))
    })

    afterEach(async () => {
        await Promise.all([entryPoint.stop(), node.stop(), remote.stop()])
        simulator.stop()
    })

    it('the node is told why the connection ended and keeps the remote as a neighbor', async () => {
        const disconnected = waitForEvent(
            getTransport(node), 'disconnected', 5000, (peerDescriptor: PeerDescriptor) => toNodeId(peerDescriptor) === remote.getNodeId()
        )
        await closeAsIdleAtRemote()
        const [, gracefulLeave, reason] = await disconnected
        expect(getTransport(node).hasConnection(remote.getNodeId())).toBe(false)
        expect(isNeighbor(node, remote)).toBe(true)
        expect(gracefulLeave).toBe(false)
        expect(reason).toBe('remote-closed-idle-over-limit')
    })

    it('the neighbor\'s connection is weak-locked again when it opens again', async () => {
        const weakLockedBefore = getTransport(node).getWeakLockedConnectionCount()
        await closeAsIdleAtRemote()
        await until(() => !getTransport(node).hasConnection(remote.getNodeId()))
        // the locks were cleared with the connection
        expect(getTransport(node).getWeakLockedConnectionCount()).toBe(weakLockedBefore - 1)
        const neighbor = (node as any).peerManager.getNeighbors().find((n: any) => n.getNodeId() === remote.getNodeId())
        expect(await neighbor.ping()).toBe(true)  // opens a connection
        await until(() => getTransport(node).hasConnection(remote.getNodeId()))
        expect(getTransport(node).getWeakLockedConnectionCount()).toBe(weakLockedBefore)
    })

    it('a remote that leaves the network is removed', async () => {
        const disconnected = waitForEvent(
            getTransport(node), 'disconnected', 5000, (peerDescriptor: PeerDescriptor) => toNodeId(peerDescriptor) === remote.getNodeId()
        )
        await remote.stop()
        const [, gracefulLeave, reason] = await disconnected
        expect(gracefulLeave).toBe(true)
        expect(reason).toBeUndefined()
        expect(isNeighbor(node, remote)).toBe(false)
    })
})
