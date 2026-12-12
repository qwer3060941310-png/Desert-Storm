/*
 * Client half of the match-making protocol: each call opens a TCP socket to the match server, sends
 * an opcode (0 create / 1 update / 2 get / 3 list) plus the payload, and reads the reply.
 *
 * Deobfuscation: fields a/b became host/port; the single-letter methods became createMatch
 * (public and host/port form), updateMatch, getMatch, listMatches and the shared closeQuietly
 * helper, named after the opcode that MatchRequestHandler dispatches on.
 * Evidence: run\map-net-match.tsv.
 *
 * == 当前只保留 opcode 2/3 ==
 * 云端架构下服务端**主动拒绝**房主自建房的登记: 线上 lobby-server.js 的 handleRegister
 * 会回一个空 match 并记日志「纯云端架构不再支持房主主机」, handleRefresh 直接断开。因此
 * createMatch / updateMatch 已删除, 不再恢复 —— 建房改走 REST 的 POST /api/cloud-room
 * (见 net/match/BackendClient#createRoom), 由后端进程池拉起战局。
 *
 * == 地址来源 ==
 * 主机与端口取自 user.config 的 multiplayer_match_host / multiplayer_match_port
 * (见 GameConfig#getMatchMakingClient), 未配置时回退到原版硬编码域名。
 */
package com.noblemaster.lib.net.match;

import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.Net;
import com.badlogic.gdx.net.Socket;
import com.badlogic.gdx.net.SocketHints;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.MatchCodec;
import com.noblemaster.lib.net.match.MatchList;
import com.noblemaster.lib.net.match.MatchListCodec;
import com.noblemaster.lib.net.match.MatchRecord;
import java.io.IOException;

public class MatchMakingClient {
    private String host;
    private int port;

    public MatchMakingClient(String string, int i2) {
        this.host = string;
        this.port = i2;
    }

    public MatchRecord getMatch(String string, long l2) {
        return MatchMakingClient.getMatch(this.host, this.port, string, l2);
    }

    public MatchList listMatches(String string) {
        return MatchMakingClient.listMatches(this.host, this.port, string);
    }

    private static MatchRecord getMatch(String string, int i1, String string2, long l3) {
        MatchRecord matchRecord;
        Socket socket = null;
        StreamDataReader streamDataReader = null;
        StreamDataWriter streamDataWriter = null;
        try {
            SocketHints socketHints = new SocketHints();
            socketHints.connectTimeout = 5000;
            socket = Gdx.net.newClientSocket(Net.Protocol.TCP, string, i1, socketHints);
            streamDataWriter = new StreamDataWriter(socket.getOutputStream());
            streamDataWriter.writeInt(2);
            streamDataWriter.writeString(string2);
            streamDataWriter.writeLong(l3);
            streamDataWriter.flush();
            streamDataReader = new StreamDataReader(socket.getInputStream());
            matchRecord = MatchCodec.read(streamDataReader);
        }
        catch (Throwable throwable) {
            MatchMakingClient.closeQuietly(socket, streamDataReader, streamDataWriter);
            throw throwable;
        }
        MatchMakingClient.closeQuietly(socket, streamDataReader, streamDataWriter);
        return matchRecord;
    }

    private static MatchList listMatches(String string, int i1, String string2) {
        MatchList matchList;
        Socket socket = null;
        StreamDataReader streamDataReader = null;
        StreamDataWriter streamDataWriter = null;
        try {
            SocketHints socketHints = new SocketHints();
            socketHints.connectTimeout = 5000;
            socket = Gdx.net.newClientSocket(Net.Protocol.TCP, string, i1, socketHints);
            streamDataWriter = new StreamDataWriter(socket.getOutputStream());
            streamDataWriter.writeInt(3);
            streamDataWriter.writeString(string2);
            streamDataWriter.flush();
            streamDataReader = new StreamDataReader(socket.getInputStream());
            matchList = MatchListCodec.read(streamDataReader);
        }
        catch (Throwable throwable) {
            MatchMakingClient.closeQuietly(socket, streamDataReader, streamDataWriter);
            throw throwable;
        }
        MatchMakingClient.closeQuietly(socket, streamDataReader, streamDataWriter);
        return matchList;
    }

    private static void closeQuietly(Socket socket, DataReader dataReader, DataWriter dataWriter) {
        if (dataReader != null) {
                dataReader.close();
            dataReader = null;
        }
        if (dataWriter != null) {
                dataWriter.close();
            dataWriter = null;
        }
        if (socket != null) {
            try {
                socket.dispose();
            }
            catch (Exception exception) {}
            socket = null;
        }
    }
}

