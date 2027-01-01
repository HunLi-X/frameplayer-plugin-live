// 共享的播放入口：解析流地址 → player.open。
// section 详情页、搜索结果都走这里；历史记录回放走 plugin.ts 的 open。
//
// 高画质档位（虎牙 原画/蓝光/2K/4K、B站 原画/4K）由服务端按登录状态鉴权：
// 未登录请求会 403（实测）。插件用观众自己填写的 Cookie/SESSDATA（secrets，可选权限）
// 带上登录态来解锁 —— 属于"观众用自己账号看自己有权看的档位"，不做任何绕过。

import { log, player, secrets, storage } from '@frameplayer/plugin';
import { huyaPlay } from './lib/huya';
import { biliPlay } from './lib/bili';
import type { Platform, StreamUrl } from './lib/types';

/** 观众自己的 B站 SESSDATA（可选权限，未开启就当没有） */
export async function bilibiliSessdata(): Promise<string | undefined> {
  try {
    return await secrets.get('bili-sessdata');
  } catch {
    return undefined;
  }
}

/** 观众自己的虎牙登录 Cookie（可选权限，未开启就当没有） */
export async function huyaCookie(): Promise<string | undefined> {
  try {
    const v = await secrets.get('huya-cookie');
    return v && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 取流格式（flv/hls）。libmpv 原生支持 HTTP-FLV（低延迟、全画质），默认优先 FLV；
 * 若播放失败，playback 的 failed 恢复会翻转这个记忆并用另一格式重连。
 */
export async function streamFormat(platform: Platform, roomId: string): Promise<'flv' | 'hls'> {
  try {
    const v = await storage.get(`fmt.${platform}.${roomId}`);
    return v === 'hls' ? 'hls' : 'flv';
  } catch {
    return 'flv';
  }
}

export async function flipStreamFormat(platform: Platform, roomId: string): Promise<'flv' | 'hls'> {
  const next = (await streamFormat(platform, roomId)) === 'flv' ? 'hls' : 'flv';
  try {
    await storage.set(`fmt.${platform}.${roomId}`, next);
  } catch {
    // 存不进就只影响本次
  }
  return next;
}

export async function resetStreamFormat(platform: Platform, roomId: string): Promise<void> {
  try {
    await storage.set(`fmt.${platform}.${roomId}`, 'flv');
  } catch {
    // 存不进也不影响播放
  }
}

export const huyaFormat = (roomId: string) => streamFormat('huya', roomId);
export const flipHuyaFormat = (roomId: string) => flipStreamFormat('huya', roomId);

/** 虎牙线路偏好（storage，可选） */
async function huyaCdnPreference(): Promise<string | undefined> {
  try {
    const v = await storage.get('huya-cdn');
    return typeof v === 'string' && v && v !== 'auto' ? v : undefined;
  } catch {
    return undefined;
  }
}

export async function savedQuality(platform: Platform, roomId: string): Promise<string> {
  try {
    const v = await storage.get(`q.${platform}.${roomId}`);
    return typeof v === 'string' && v ? v : '0';
  } catch {
    return '0';
  }
}

async function rememberQuality(platform: Platform, roomId: string, quality: string): Promise<void> {
  try {
    await storage.set(`q.${platform}.${roomId}`, quality);
  } catch {
    // 存不进也不影响播放
  }
}

export interface LivePlay {
  stream: StreamUrl;
  title: string;
}

/** 解析某个房间的最新流地址（清晰度不传则用记忆过的/默认） */
export async function resolveLive(
  platform: Platform,
  roomId: string,
  qualityId?: string,
  formatOverride?: 'flv' | 'hls',
): Promise<LivePlay> {
  const quality = qualityId ?? (await savedQuality(platform, roomId));
  const format = formatOverride ?? (await streamFormat(platform, roomId));
  if (platform === 'huya') {
    const prefer = await huyaCdnPreference();
    const cookie = await huyaCookie();
    const { stream, detail } = await huyaPlay(roomId, quality, prefer, cookie, format);
    log.info(
      '取流成功:',
      platform,
      roomId,
      `档位=${quality || '默认'}`,
      `格式=${format}`,
      `主机=${new URL(stream.url).host}`,
    );
    return { stream, title: detail.title || detail.streamer || roomId };
  }
  const sessdata = await bilibiliSessdata();
  const { stream, detail } = await biliPlay(roomId, quality, sessdata, format);
  log.info(
    '取流成功:',
    platform,
    roomId,
    `档位=${quality}`,
    `格式=${format}`,
    `主机=${new URL(stream.url).host}`,
  );
  return { stream, title: detail.title || detail.streamer || roomId };
}

/** 打开直播。失败抛错（调用方展示），房间未开播抛 Error('房间未开播')。 */
export async function openLive(platform: Platform, roomId: string, qualityId?: string): Promise<void> {
  const quality = qualityId ?? (await savedQuality(platform, roomId));
  // 手动重新点开直播时回到低延迟实时 FLV（避免旧版失败后把房间永久锁死在 HLS）
  await resetStreamFormat(platform, roomId);
  const { stream, title } = await resolveLive(platform, roomId, quality, 'flv');
  await rememberQuality(platform, roomId, quality);
  try {
    await player.open({
      key: roomId,
      source: platform,
      url: stream.url,
      title,
      headers: stream.headers,
      startAt: 0,
      shareable: true,
    });
  } catch (e) {
    // 播放器拒收影片（地址不可达/头部问题等）时把完整原因写进日志，方便排查
    log.error('player.open 被拒:', (e as Error)?.message ?? e, '| url:', stream.url);
    throw e;
  }
}
