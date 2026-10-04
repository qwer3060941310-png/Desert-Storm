/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ui;

import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.ListBox;
import com.desertstormfront.ui.Widget;

class ListBoxListener
implements ActionListener {
    final /* synthetic */ ListBox enclosingInstance;

    ListBoxListener(ListBox listBox) {
        this.enclosingInstance = listBox;
    }

    @Override
    public void onAction(Widget widget) {
        int i2 = (Integer)widget.getData();
        if (i2 == 0) {
            this.enclosingInstance.setSelectedIndex(ListBox.getSelectedIndex(this.enclosingInstance) - 1);
        } else {
            this.enclosingInstance.setSelectedIndex(ListBox.getSelectedIndex(this.enclosingInstance) + 1);
        }
        ListBox.setChanged(this.enclosingInstance, true);
    }
}

