/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

import com.desertstormfront.world.DijkstraNode;

strictfp final class SortedNodeQueue {
    private DijkstraNode head = new DijkstraNode(null);
    private int size;

    private SortedNodeQueue() {
    }

    public final DijkstraNode poll() {
        return DijkstraNode.getNext(this.head);
    }

    public final void clear() {
        this.size = 0;
    }

    public final void insert(DijkstraNode dijkstraNode) {
        int i2 = DijkstraNode.getCost(dijkstraNode);
        DijkstraNode dijkstraNode2 = this.head;
        DijkstraNode dijkstraNode3 = DijkstraNode.getNext(dijkstraNode2);
        int i5 = 0;
        while (i5 < this.size) {
            if (i2 <= DijkstraNode.getCost(dijkstraNode3)) {
                DijkstraNode.setNext(dijkstraNode2, dijkstraNode);
                DijkstraNode.setNext(dijkstraNode, dijkstraNode3);
                ++this.size;
                return;
            }
            dijkstraNode2 = dijkstraNode3;
            dijkstraNode3 = DijkstraNode.getNext(dijkstraNode2);
            ++i5;
        }
        DijkstraNode.setNext(dijkstraNode2, dijkstraNode);
        ++this.size;
    }

    public final void remove(DijkstraNode dijkstraNode) {
        DijkstraNode dijkstraNode2 = this.head;
        DijkstraNode dijkstraNode3 = DijkstraNode.getNext(dijkstraNode2);
        int i4 = 0;
        while (i4 < this.size) {
            if (dijkstraNode3 == dijkstraNode) {
                DijkstraNode.setNext(dijkstraNode2, DijkstraNode.getNext(dijkstraNode));
                --this.size;
                return;
            }
            dijkstraNode2 = dijkstraNode3;
            dijkstraNode3 = DijkstraNode.getNext(dijkstraNode2);
            ++i4;
        }
    }

    public final int size() {
        return this.size;
    }

    /* synthetic */ SortedNodeQueue(SortedNodeQueue sortedNodeQueue) {
        this();
    }
}

