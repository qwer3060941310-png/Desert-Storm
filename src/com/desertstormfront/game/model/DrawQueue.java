/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.model;

import com.desertstormfront.game.model.DrawQueueNode;
import com.desertstormfront.game.model.Sortable;
import java.util.ArrayList;
import java.util.List;

public final class DrawQueue {
    private DrawQueueNode head = new DrawQueueNode(null);
    private int size;
    private List nodePool;

    public DrawQueue(int i1) {
        this.nodePool = new ArrayList(i1);
        int i2 = 0;
        while (i2 < i1) {
            this.nodePool.add(new DrawQueueNode(null));
            ++i2;
        }
    }

    public final Sortable poll() {
        if (this.size > 0) {
            DrawQueueNode drawQueueNode = DrawQueueNode.getNext(this.head);
            DrawQueueNode.setNext(this.head, DrawQueueNode.getNext(drawQueueNode));
            DrawQueueNode.setNext(drawQueueNode, (DrawQueueNode)null);
            Sortable sortable = DrawQueueNode.getValue(drawQueueNode);
            DrawQueueNode.setNext(drawQueueNode, (DrawQueueNode)null);
            --this.size;
            this.nodePool.add(drawQueueNode);
            return sortable;
        }
        return null;
    }

    public final void add(Sortable sortable) {
        float f2 = sortable.getSortValue();
        DrawQueueNode drawQueueNode = this.head;
        DrawQueueNode drawQueueNode2 = DrawQueueNode.getNext(drawQueueNode);
        int n = 0;
        while (n < this.size) {
            if (f2 <= DrawQueueNode.getValue(drawQueueNode2).getSortValue()) {
                DrawQueueNode drawQueueNode3 = this.nodePool.size() > 0 ? (DrawQueueNode)this.nodePool.remove(this.nodePool.size() - 1) : new DrawQueueNode(null);
                DrawQueueNode.setNext(drawQueueNode3, drawQueueNode2);
                DrawQueueNode.setValue(drawQueueNode3, sortable);
                DrawQueueNode.setNext(drawQueueNode, drawQueueNode3);
                ++this.size;
                return;
            }
            drawQueueNode = drawQueueNode2;
            drawQueueNode2 = DrawQueueNode.getNext(drawQueueNode);
            ++n;
        }
        DrawQueueNode drawQueueNode4 = this.nodePool.size() > 0 ? (DrawQueueNode)this.nodePool.remove(this.nodePool.size() - 1) : new DrawQueueNode(null);
        DrawQueueNode.setValue(drawQueueNode4, sortable);
        DrawQueueNode.setNext(drawQueueNode, drawQueueNode4);
        ++this.size;
    }
}

