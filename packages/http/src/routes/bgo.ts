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

router.get("/stream-info", async (ctx) => {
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
    const info = await getStream({
      signal,
      channelId: normalizedRoomId,
      quality: 0,
      streamPriorities: [],
      sourcePriorities: [],
      formatPriorities: ["flv"],
    });
    const body = { stream: info.currentStream.url };
    if (dev) {
      body["dev"] = info;
    }
    return body;
  });
});

export default router;
