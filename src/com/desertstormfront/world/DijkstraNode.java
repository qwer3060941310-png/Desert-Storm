/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

strictfp final class DijkstraNode {
    private final int x;
    private final int y;
    private DijkstraNode next;
    private int cost;

    private DijkstraNode() {
        this(0, 0);
    }

    private DijkstraNode(int i1, int i2) {
        this.x = i1;
        this.y = i2;
    }

    /* synthetic */ DijkstraNode(DijkstraNode dijkstraNode) {
        this();
    }

    static /* synthetic */ DijkstraNode getNext(DijkstraNode dijkstraNode) {
        return dijkstraNode.next;
    }

    static /* synthetic */ int getCost(DijkstraNode dijkstraNode) {
        return dijkstraNode.cost;
    }

    static /* synthetic */ void setNext(DijkstraNode dijkstraNode, DijkstraNode dijkstraNode2) {
        dijkstraNode.next = dijkstraNode2;
    }

    /* synthetic */ DijkstraNode(int i1, int i2, DijkstraNode dijkstraNode) {
        this(i1, i2);
    }

    static /* synthetic */ void setCost(DijkstraNode dijkstraNode, int i1) {
        dijkstraNode.cost = i1;
    }

    static /* synthetic */ int getY(DijkstraNode dijkstraNode) {
        return dijkstraNode.y;
    }

    static /* synthetic */ int getX(DijkstraNode dijkstraNode) {
        return dijkstraNode.x;
    }
}

