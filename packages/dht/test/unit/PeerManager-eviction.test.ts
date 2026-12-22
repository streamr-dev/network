/**
 * When a k-bucket is full and cannot split, PeerManager.onKBucketPing decides whether a new contact takes the place
 * of an existing neighbor. It may replace the furthest neighbor only if it is closer to the local node: a new
 * contact further than every neighbor must be ignored. Otherwise the replaced neighbor comes back in the next
 * discovery answer and replaces the new contact again, and every add pings the added contact (which opens a
 * connection when there is none).
 */
import { wait } from '@streamr/utils'
import { PeerManager } from '../../src/dht/PeerManager'
import { DhtNodeRpcRemote } from '../../src/dht/DhtNodeRpcRemote'
import { type DhtAddress, toDhtAddressRaw, toNodeId } from '../../src/identifiers'
import { NodeType, type PeerDescriptor } from '../../generated/packages/dht/protos/DhtRpc'
import { MockRpcCommunicator } from '../utils/mock/MockRpcCommunicator'

const descriptor = (hex: string): PeerDescriptor => ({
    nodeId: toDhtAddressRaw(hex.padEnd(40, hex === 'ff' ? 'f' : '0') as DhtAddress),
    type: NodeType.NODEJS
})

const LOCAL = descriptor('00')  // 0x0000…
// the ids differ in the top byte: KBucket.distance folds the XOR distance into a JS number
const NEAR_1 = descriptor('81')  // 0x8100…
const NEAR_2 = descriptor('82')  // 0x8200…
const FAR = descriptor('ff')  // 0xffff…: further than both

const createManager = (pings: DhtAddress[]) => {
    return new PeerManager({
        localNodeId: toNodeId(LOCAL),
        localPeerDescriptor: LOCAL,
        numberOfNodesPerKBucket: 2,
        createDhtNodeRpcRemote: (peerDescriptor: PeerDescriptor) => new class extends DhtNodeRpcRemote {
            private readonly pings = pings
            override async ping(): Promise<boolean> {
                this.pings.push(toNodeId(peerDescriptor))
                return true
            }
        }(LOCAL, peerDescriptor, 'layer0', new MockRpcCommunicator()),
        hasConnection: () => false,  // no open connections, so each ping would open one
        lockId: 'layer0'
    } as any)
}

const neighborIds = (manager: PeerManager) => manager.getNeighbors().map((n) => n.getNodeId())

describe('PeerManager full k-bucket', () => {

    it('a new contact further than every neighbor does not replace a neighbor', () => {
        const manager = createManager([])
        manager.addContact(NEAR_1)
        manager.addContact(NEAR_2)
        manager.addContact(FAR)
        const ids = neighborIds(manager)
        expect(ids).toContain(toNodeId(NEAR_1))
        expect(ids).toContain(toNodeId(NEAR_2))
        expect(ids).not.toContain(toNodeId(FAR))
        manager.stop()
    })

    it('a new contact closer than the furthest neighbor replaces it', () => {
        const manager = createManager([])
        manager.addContact(NEAR_2)
        manager.addContact(FAR)
        manager.addContact(NEAR_1)
        const ids = neighborIds(manager)
        expect(ids).toContain(toNodeId(NEAR_1))
        expect(ids).toContain(toNodeId(NEAR_2))
        expect(ids).not.toContain(toNodeId(FAR))
        manager.stop()
    })

    it('the same discovery answers repeated do not change the neighbors or ping again', async () => {
        const pings: DhtAddress[] = []
        const manager = createManager(pings)
        manager.addContact(NEAR_1)
        manager.addContact(NEAR_2)
        manager.addContact(FAR)
        await wait(0)
        const pingsAfterJoin = pings.length
        const changes: string[] = []
        ;(manager as any).neighbors.on('added', (c: DhtNodeRpcRemote) => changes.push('+' + c.getNodeId()))
        ;(manager as any).neighbors.on('removed', (c: DhtNodeRpcRemote) => changes.push('-' + c.getNodeId()))
        // five discovery rounds, each answering with the same three contacts
        for (let round = 0; round < 5; round++) {
            manager.addContact(NEAR_1)
            manager.addContact(NEAR_2)
            manager.addContact(FAR)
        }
        await wait(0)
        expect(changes).toEqual([])
        expect(pings.length).toBe(pingsAfterJoin)
        manager.stop()
    })
})
