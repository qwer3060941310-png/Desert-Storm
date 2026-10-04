/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.model;

import com.desertstormfront.game.model.Sortable;

final class DrawQueueNode {
    private DrawQueueNode next;
    private Sortable value;

    private DrawQueueNode() {
    }

    /* synthetic */ DrawQueueNode(DrawQueueNode drawQueueNode) {
        this();
    }

    static /* synthetic */ DrawQueueNode getNext(DrawQueueNode drawQueueNode) {
        return drawQueueNode.next;
    }

    static /* synthetic */ void setNext(DrawQueueNode drawQueueNode, DrawQueueNode drawQueueNode2) {
        drawQueueNode.next = drawQueueNode2;
    }

    static /* synthetic */ Sortable getValue(DrawQueueNode drawQueueNode) {
        return drawQueueNode.value;
    }

    static /* synthetic */ void setValue(DrawQueueNode drawQueueNode, Sortable sortable) {
        drawQueueNode.value = sortable;
    }
}

