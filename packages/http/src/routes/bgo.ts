import Router from "@koa/router";

import { getInfo, getStream } from "@bililive-tools/douyin-recorder/stream.js";
import { provider } from "@bililive-tools/douyin-recorder/index.js";
import { bgoRequest, parseBgoRoomId, parseBgoUrl } from "./bgoRequest.js";

const router = new Router({
  prefix: "/bgo",
});

router.get("/channel-info", async (ctx) => {
  const channelUrl = parseBgoUrl(ctx.request.query.url);
  if (!channelUrl) {
    ctx.body = { error: "Invalid url" };
    ctx.status = 400;
    return;
  }
  await bgoRequest(ctx, (signal) => provider.resolveChannelInfoFromURL(channelUrl, { signal }));
});

router.get("/live-info", async (ctx) => {
  const { roomId, platform, dev } = ctx.request.query;
  if (platform !== "douyin") {
    ctx.body = { error: "Platform not supported" };
    ctx.status = 400;
    return;
  }
  const normalizedRoomId = parseBgoRoomId(roomId);
  if (!normalizedRoomId) {
    ctx.body = { error: "Invalid roomId" };
    ctx.status = 400;
    return;
  }
  await bgoRequest(ctx, async (signal) => {
    const info = await getInfo(normalizedRoomId, { api: "balance", signal });
    const body = {
      title: info.title,
      owner: info.owner,
      living: info.living,
    };
    if (dev) {
      body["dev"] = info;
    }
    return body;
  });
});

// 同一次取流返回各档位和格式，不暴露完整上游响应。派生的真原画不沿用音频档的参数。
function listStreams(info: Awaited<ReturnType<typeof getStream>>) {
  return info.sources.flatMap((source) =>
    source.streams.flatMap((stream) => {
      const profile = info.streams.find((item) => item.key === stream.quality);
      // 部分档位（如 md）只存在于 stream_data 中，缺少画质列表条目。
      const params = source.streamMap[stream.quality]?.main?.sdk_params;
      let sdk: Record<string, unknown> = {};
      if (params) {
        try {
          sdk = JSON.parse(params) ?? {};
        } catch {
          // 可选的编码信息解析失败不影响地址和选流。
        }
      }
      return (["flv", "hls"] as const).flatMap((format) => {
        const url = stream[format];
        if (!url || !URL.canParse(url) || !/^https?:\/\//i.test(url)) return [];
        const onlyAudio =
          stream.quality === "ao" || new URL(url).searchParams.get("only_audio") === "1";
        return [
          {
            quality: stream.quality,
            name: stream.name === "未知" ? profile?.desc || stream.quality : stream.name,
            format,
            url,
            onlyAudio,
            ...(!onlyAudio && {
              codec: String(sdk.VCodec || profile?.codec || "") || undefined,
              resolution:
                String(sdk.resolution || profile?.resolution || stream.roomResolution || "") ||
                undefined,
              bitRate: Number(sdk.vbitrate || profile?.bitRate) || undefined,
              fps: Number(sdk.fps || profile?.fps) || undefined,
            }),
          },
        ];
      });
    }),
  );
}

router.get("/stream-info", async (ctx) => {
  const { roomId, platform, dev, streams } = ctx.request.query;
  if (platform !== "douyin") {
    ctx.body = { error: "Platform not supported" };
    ctx.status = 400;
    return;
  }
  const normalizedRoomId = parseBgoRoomId(roomId);
  if (!normalizedRoomId) {
    ctx.body = { error: "Invalid roomId" };
    ctx.status = 400;
    return;
  }
  await bgoRequest(ctx, async (signal) => {
    const info = await getStream({
      signal,
      channelId: normalizedRoomId,
      quality: 0,
      streamPriorities: [],
      sourcePriorities: [],
      formatPriorities: streams === "1" ? ["flv", "hls"] : ["flv"],
    });
    const body = {
      stream: info.currentStream.url,
      ...(streams === "1" && { streams: listStreams(info) }),
    };
    if (dev) {
      body["dev"] = info;
    }
    return body;
  });
});

export default router;
