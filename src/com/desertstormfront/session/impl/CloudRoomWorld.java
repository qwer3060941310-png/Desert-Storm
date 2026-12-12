/*
 * 云端建房的世界序列化: 把房主在遭遇战设置里配好的整个世界按原版格式序列化并 base64 编码。
 *
 * == 为什么必须上传整份世界, 而不是只报地图名 ==
 * 服务端 POST /api/cloud-room 接受二选一: `world`(base64) 或 `mapName`。只报地图名的话,
 * 服务端只能用官方地图索引重建一个标准世界, 房主在设置界面里做的一切都会丢失
 * (自定义地图、资源改动、时限、视野、可造单位……)。因此只要界面允许配置, 就上传整份世界。
 *
 * == 与自建房序列化的关系 ==
 * 与 LocalServerWorld 用的是同一个 WorldSerializer 格式, 所以同一份世界既能落盘给
 * 本地服务端 (--world-file), 也能 base64 上传给云端进程池 —— 权威侧只有一种世界来源。
 *
 * == base64 实现 ==
 * 用 libGDX 自带的 Base64Coder (已在 classpath 内, 门禁要求离线可移植, 不引新 jar)。
 * 刻意避开 encodeLines(): 它按 76 字节插换行, 那是给 MIME 用的, 嵌进 JSON 会把请求体
 * 弄脏。encode(byte[]) 返回不带换行的裸编码。
 */
package com.desertstormfront.session.impl;

import com.badlogic.gdx.utils.Base64Coder;
import com.desertstormfront.game.World;
import com.desertstormfront.io.WorldSerializer;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import java.io.ByteArrayOutputStream;

public final class CloudRoomWorld {
    private CloudRoomWorld() {
    }

    /**
     * 序列化世界并编码为 base64。
     *
     * @return 可直接放进 JSON 的 base64 文本 (无换行)
     */
    public static String serializeToBase64(World world) {
        if (world == null) {
            return null;
        }
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataWriter writer = new StreamDataWriter(bos);
        WorldSerializer.write(writer, world);
        writer.flush();
        return new String(Base64Coder.encode(bos.toByteArray()));
    }
}