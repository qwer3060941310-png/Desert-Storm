/*
 * 无头 Net 存根: 把 libGDX 的 Net/Socket 接口落到 java.net 上。
 *
 * 联调需要真实 TCP, 但不能依赖 LWJGL 后端。这个存根只实现联调必需的
 * newClientSocket; 服务端监听与 HTTP 在客户端联调中用不到, 明确抛
 * UnsupportedOperationException 而不是悄悄返回 null, 避免问题被拖到后面才暴露。
 */
package com.desertstormfront.test.support;

import com.badlogic.gdx.Net;
import com.badlogic.gdx.net.ServerSocket;
import com.badlogic.gdx.net.ServerSocketHints;
import com.badlogic.gdx.net.Socket;
import com.badlogic.gdx.net.SocketHints;
import java.io.IOException;
import java.net.InetSocketAddress;

public final class HeadlessNet implements Net {
    @Override
    public Socket newClientSocket(Protocol protocol, String host, int port, SocketHints hints) {
        int timeout = hints == null ? 5000 : hints.connectTimeout;
        try {
            java.net.Socket s = new java.net.Socket();
            s.connect(new InetSocketAddress(host, port), timeout);
            s.setTcpNoDelay(true);
            s.setKeepAlive(true);
            return new TcpSocket(s);
        }
        catch (IOException e) {
            throw new RuntimeException("connect failed: " + host + ":" + port, e);
        }
    }

    @Override
    public ServerSocket newServerSocket(Protocol protocol, int port, ServerSocketHints hints) {
        throw new UnsupportedOperationException("headless test net cannot listen");
    }

    @Override
    public void sendHttpRequest(HttpRequest request, HttpResponseListener listener) {
        throw new UnsupportedOperationException("headless test net cannot do HTTP");
    }

    @Override
    public void cancelHttpRequest(HttpRequest request) {
        throw new UnsupportedOperationException("headless test net cannot do HTTP");
    }

    @Override
    public void openURI(String uri) {
        throw new UnsupportedOperationException("headless test net cannot open URIs");
    }

    /** 把 java.net.Socket 适配成 libGDX 的 Socket 接口。 */
    private static final class TcpSocket implements Socket {
        private final java.net.Socket socket;

        TcpSocket(java.net.Socket socket) {
            this.socket = socket;
        }

        @Override
        public boolean isConnected() {
            return this.socket.isConnected() && !this.socket.isClosed();
        }

        @Override
        public java.io.InputStream getInputStream() {
            try {
                return this.socket.getInputStream();
            }
            catch (IOException e) {
                throw new RuntimeException(e);
            }
        }

        @Override
        public java.io.OutputStream getOutputStream() {
            try {
                return this.socket.getOutputStream();
            }
            catch (IOException e) {
                throw new RuntimeException(e);
            }
        }

        @Override
        public String getRemoteAddress() {
            java.net.SocketAddress a = this.socket.getRemoteSocketAddress();
            return a == null ? "?" : a.toString();
        }

        @Override
        public void dispose() {
            try {
                this.socket.close();
            }
            catch (IOException ignored) {
                // 关闭失败无需处理: 调用方只关心连接已断开
            }
        }
    }
}
