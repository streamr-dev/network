/**
 * The weak lock keeps our own connection GC from closing the connection to a k-bucket neighbor. The connection
 * manager clears all locks of a connection when it closes; a neighbor whose idle connection the remote closed
 * (remote-closed-idle-over-limit) stays in the bucket, so its lock must come back when a connection opens again.
 */
import { PeerManager } from '../../src/dht/PeerManager'
import { DhtNodeRpcRemote } from '../../src/dht/DhtNodeRpcRemote'
import { type DhtAddress, toDhtAddressRaw, toNodeId } from '../../src/identifiers'
import { NodeType, type PeerDescriptor } from '../../generated/packages/dht/protos/DhtRpc'
import { MockRpcCommunicator } from '../utils/mock/MockRpcCommunicator'

const descriptor = (hex: string): PeerDescriptor => ({ nodeId: toDhtAddressRaw(hex.padEnd(40, '0') as DhtAddress), type: NodeType.NODEJS })

const LOCAL = descriptor('00')
const NEIGHBOR = descriptor('70')
const OTHER = descriptor('60')

const createManager = (weakLocked: Set<DhtAddress>) => new PeerManager({
    localNodeId: toNodeId(LOCAL),
    localPeerDescriptor: LOCAL,
    numberOfNodesPerKBucket: 8,
    createDhtNodeRpcRemote: (peerDescriptor: PeerDescriptor) => new DhtNodeRpcRemote(LOCAL, peerDescriptor, 'layer0', new MockRpcCommunicator()),
    hasConnection: () => true,
    connectionLocker: {
        weakLockConnection: (nodeId: DhtAddress) => weakLocked.add(nodeId),
        weakUnlockConnection: (nodeId: DhtAddress) => weakLocked.delete(nodeId)
    },
    lockId: 'layer0'
} as any)

describe('PeerManager neighbor lock', () => {

    it('a neighbor that stayed in the bucket gets its weak lock back when a connection opens again', () => {
        const weakLocked = new Set<DhtAddress>()
        const manager = createManager(weakLocked)
        manager.addContact(NEIGHBOR)
        expect(weakLocked.has(toNodeId(NEIGHBOR))).toBe(true)
        weakLocked.delete(toNodeId(NEIGHBOR))    // the connection closed: ConnectionManager.onDisconnected clears all locks
        expect(manager.getNeighborCount()).toBe(1)    // remote-closed-idle-over-limit: it stays our neighbor
        manager.restoreNeighborLock(toNodeId(NEIGHBOR))    // a connection to it opened again
        expect(weakLocked.has(toNodeId(NEIGHBOR))).toBe(true)
        manager.stop()
    })

    it('a node that is not in the bucket is not locked', () => {
        const weakLocked = new Set<DhtAddress>()
        const manager = createManager(weakLocked)
        manager.addContact(NEIGHBOR)
        manager.restoreNeighborLock(toNodeId(OTHER))
        expect(weakLocked.has(toNodeId(OTHER))).toBe(false)
        manager.removeNeighbor(toNodeId(NEIGHBOR))
        expect(weakLocked.has(toNodeId(NEIGHBOR))).toBe(false)
        manager.restoreNeighborLock(toNodeId(NEIGHBOR))    // no longer a neighbor: stays unlocked
        expect(weakLocked.has(toNodeId(NEIGHBOR))).toBe(false)
        manager.stop()
    })
})
